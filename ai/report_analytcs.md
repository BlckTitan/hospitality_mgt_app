**Report and Analytics**

This document is the **financial metrics** catalog (RevPAR, GOPPAR, cost %, liquidity ratios, and so on).

- Property dashboard after login: `/admin/dashboard` (`reports.read`) — rooms, housekeeping, inventory, today’s Beverages, Restaurant today, billing, and staff turnover (`staff.read`). P&L / RevPAR needs `reports.financial.read` (withheld from Supervisor). The same year summary is at the top of `/admin/staff`. Spec: `ai/dashboard.md`.
- Users without `reports.read` land on `/admin/staff/myProfile`, not the dashboard.
- **Bar hub (implemented):** `/admin/bar-management` (`beverages.read`; live may still check `fnb.read`). Periods Daily / Weekly / Monthly / Yearly / YoY. Commercial KPIs (revenue, gross profit, pour cost %, waste/comps, store variance) and tabbed charts from `salesSummaries` are **stock-implied control** metrics. Health KPIs from `getBarHealthMetrics`. Spec: `ai/Bar inventory and sales management system design PRD.md`.
- **Beverage POS v1 (implemented):** `/admin/pos` terminal + `/admin/pos/orders` + `/admin/pos/cash-up`. Guest Beverages on the property dashboard / P&L is settled beverage POS order totals (`orders` / `orderLines` + `payments`), not stock disappearance. Bar hub stock-implied revenue must not be dual-counted into TRevPAR. Cash shortages from cash-up feed `staffLiabilities` → payroll deduction or collect/waive (`/admin/bar-management/liabilities`).
- Bar **stock sales** remain stock disappearance after waste/comps (`totalStock − closingStock − waste − comps` × `unitPrice`) for float control and pour cost. Average check and RevPASH stay catalog-only until Restaurant cover metrics are reported separately.
- **Restaurant (live R1–R4):** food menu with photos, recipes, restaurant-owned ingredient inventory, tables, restaurant POS (open restaurant shift required) / kitchen board, check list with waiter and check ID, settle + room charge, ingredient deduct on settle, dashboard **Restaurant today** + P&L `restaurantRevenue`. Spec: `ai/Restaurant management system design PRD.md`. Do not merge beverage `orders` with `restaurantOrders`. Food cost % is live on the today snapshot; Average Check / RevPASH / prime cost remain catalog metrics for later reporting.
- **Rooms revenue (implemented):** earned lodging is the agreed nightly charge for nights a checked-in or checked-out guest has already stayed. Confirmed future nights are on the books, not in ADR, occupancy, or RevPAR. A short stay posts once on its arrival business date. Early checkout releases the unused nights. Past availability counts active rooms; out-of-order and maintenance apply from today forward. A current period stops at today. Spec: `ai/dashboard.md` and `ai/ERD.md` (Reservation).

To truly measure the financial health of a hospitality enterprise (hotels, resorts, restaurants, etc.), you must track a comprehensive set of metrics that address four core areas: Operational Performance, Profitability, Liquidity & Solvency, and Efficiency.

Below is a breakdown of the key metrics, including hospitality-specific indicators and general financial ratios:

1. Operational Performance (Revenue & Core Activity)
These metrics assess how effectively the core hospitality assets (rooms, seats, services) are being utilized to generate revenue.

Metric,Calculation (Example for Hotels),Why it Matters
Revenue Per Available Room (RevPAR),Total Room Revenue/Total Available Rooms OR ADR×Occupancy Rate,"The single most important measure of room revenue generation, combining both pricing (ADR) and utilization (Occupancy)."
Occupancy Rate,(Earned overnight nights through today / Available room nights through today)×100,Measures the demand for your property's rooms/inventory. Confirmed future nights stay out of the rate. A current period stops at today.
Average Daily Rate (ADR),Total Room Revenue/Total Rooms Sold,"Measures the average price achieved per room, reflecting pricing strategy."
Total Revenue Per Available Room (TRevPAR),Total Hotel Revenue/Total Available Rooms,"A broader measure that includes all revenue streams (Beverages, Restaurant, spa, etc.) per available room."
Average Check / Average Spend Per Customer,Total Sales/Total Customers/Covers,"Crucial for Restaurant operations, indicating the average value of a sale."
Revenue Per Available Seat Hour (RevPASH),Total Outlet Revenue/(Available Seats×Operating Hours),A key metric for Restaurant operations to measure efficiency of seating capacity over time.

2. Profitability Metrics
These metrics assess the enterprise's ability to turn revenue into profit after accounting for costs.

Metric,Calculation,Why it Matters
Gross Operating Profit Per Available Room (GOPPAR),Gross Operating Profit (GOP)/Total Available Rooms,"Measures profitability on a per-room basis before non-operating expenses (like rent, interest, taxes, depreciation). It reflects operational management efficiency."
EBITDA / GOP Margin,(EBITDA/Total Revenue)×100 OR (GOP/Total Revenue)×100,"EBITDA (Earnings Before Interest, Taxes, Depreciation, and Amortization) is a key measure of core operating financial performance, often used for valuation and comparing against competitors."
Net Profit Margin,(Net Income/Total Revenue)×100,"The ultimate ""bottom line,"" showing the percentage of total revenue that results in net profit after all expenses, including taxes and interest."
Gross Profit Margin,(Revenue−Cost of Goods Sold)/Revenue,"Particularly important for Restaurant and Beverages, indicating the profitability of sales after direct production costs."
Return on Assets (ROA),Net Income/Total Assets,"Measures how efficiently the enterprise is using its assets (e.g., building, equipment) to generate profit."
Return on Equity (ROE),Net Income/Shareholders’ Equity,Measures the return generated on the owners' investment.

3. Cost & Efficiency Ratios
These ratios highlight cost control and how efficiently resources are being managed, which is critical in an industry with high fixed and variable costs.

Metric,Calculation,Why it Matters
Labor Cost Percentage,(Total Labor Costs/Total Revenue)×100,"Labor is a major expense; this ratio tracks its proportion of total sales, revealing staffing efficiency."
Food Cost Percentage (Restaurant),(Cost of Food Sold/Restaurant Revenue)×100,"Primary control metric for Restaurant ingredient cost management."
Pour Cost Percentage (Beverages),(Cost of Beverage Sold/Beverage Revenue)×100,"Primary control metric for Beverages / bar pour cost."
Cost Per Occupied Room (CPOR),Total Operational Costs of Rooms/Total Rooms Sold,"Measures the variable cost of servicing an occupied room (e.g., utilities, housekeeping supplies)."
Prime Cost (Restaurant),Cost of Goods Sold+Total Labor Costs,The two largest controllable expenses in a restaurant; keeping this low is vital for Restaurant profitability.
Prime Cost (Beverages),Beverage COGS+Beverages Labor Costs,Controllable expenses for the live bar module.
Inventory Turnover,Cost of Goods Sold/Average Inventory Value,"Measures how quickly inventory is sold and replaced, indicating efficiency and minimizing waste/spoilage."

4. Liquidity & Solvency (Financial Stability)
These ratios assess the enterprise's ability to meet its short-term and long-term financial obligations.

Metric,Calculation,Why it Matters
Current Ratio,Current Assets/Current Liabilities,"A measure of short-term liquidity. A ratio between 1.2 and 2.0 is generally considered healthy, meaning the enterprise can cover its short-term debts."
Quick Ratio (Acid-Test Ratio),(Current Assets−Inventory)/Current Liabilities,"A stricter measure of liquidity, showing ability to pay short-term debt without relying on selling inventory (which can be difficult in a crunch)."
Debt-to-Equity Ratio,Total Debt/Shareholders’ Equity,"A measure of solvency and leverage, showing the proportion of debt used to finance assets relative to equity. A lower ratio indicates lower financial risk."
Interest Coverage Ratio,EBIT/Interest Expense,Measures the ability to cover interest payments on outstanding debt. A higher ratio indicates better health.
Cash Flow from Operations,(Found on the Cash Flow Statement),Measures the actual cash generated by the core business activities. Positive cash flow is paramount for survival.

5. Bar hub (live on `/admin/bar-management`)

These are the Beverages operational metrics the app actually computes today (pour cost, stock-implied control).

Metric,Calculation,Where
Total revenue / qty,Sum of current-period `salesSummaries` (YoY uses monthly YTD vs last year),KPI row 1
Active bars / staff,Distinct bars and waiters in that period’s summaries,KPI row 1
Stock days finalized,Waiter–bar–day sessions where every `userStockLogs` row is `isFinalized`,KPI row 2
Open / stale reorders,Open count; unresolved (open + acknowledged) aged ≥ 24h; oldest alert age,KPI row 2 (`inventory.read`)
Revenue per waiter-shift,Live `salesValue` / distinct `shiftId` (or user+date),KPI row 2
Bar / waiter performance,Grouped `totalRevenue` (waiters also show per-shift),tabs
Revenue trend,Last N `periodKey`s; YoY two monthly series,tab
Sales by category / SKU,Revenue by `beverage.category`; top 5 and slowest 5 SKUs,tabs

6. Employee turnover (live on the dashboard Staff tab and the top of `/admin/staff`)

This is people turnover, not inventory turnover. Query: `getStaffTurnover` (`staff.read` on the selected `propertyId`). Calculation: `lib/staffTurnover.ts`.

Metric,Calculation,Where
Headcount,People employed now, including on leave,Staff tab and staff page strip
Hired,`dateRecruited` (else creation time) inside the period,Staff tab and staff page strip
Left,Terminated with `dateTerminated` inside the period,Staff tab and staff page strip
Turnover,(People who left / people employed at any point in the period) × 100,Staff tab (month or year, default year) and staff page (current year)
Average tenure,Mean time employed for people still on staff,Staff tab and staff page strip
