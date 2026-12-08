'use client';

import type { ReactNode } from 'react';
import { useMemo, useState } from 'react';
import Link from 'next/link';
import { Button } from '../../../../shared/button';
import { useQuery } from 'convex/react';
import { api } from '../../../../convex/_generated/api';
import { Id } from '../../../../convex/_generated/dataModel';
import { formatPropertyMoney } from '../../inventory-management/components/money';
import {
  CASH_PERIOD_KINDS,
  cashPeriodBounds,
  cashPeriodLabel,
  shiftCashPeriodAnchor,
  type CashPeriodKind,
} from '../../../../lib/cashPeriod';
import { EXPENSE_CATEGORY_OPTIONS } from '../../expenses/components/categoryLabels';
import { BillingCharts } from '../../billing/components/billingCharts';
import { RevenueExpenditureChart } from './revenue-expenditure-chart';
import { ExpenditureMixChart, RevenueMixChart } from './source-mix-charts';
import { SalesByDayChart } from './sales-by-day-chart';
import { usePermissions } from '../../../../hooks/usePermissions';
import { isWaiterView } from '../../../../lib/staff-scope';
import { intervalLabel, reminderPhrase } from '../../maintenance/components/maintenanceScheduleFields';
import { GuideTopic } from '../../../../shared/pageGuide';
import { ExportBar, usePropertyLabel } from '../../../../shared/exportBar';
import type { ReportMetric } from '../../../../lib/tableExport';
import { DASHBOARD_GUIDE_ID } from './dashboardPageGuide';

function formatWhen(value?: number) {
  if (!value) return '—';
  return new Date(value).toLocaleString();
}

function formatPct(value: number) {
  return `${value.toFixed(1)}%`;
}

function Kpi({
  label,
  value,
  warn,
  sectionId,
}: {
  label: string;
  value: string | number;
  warn?: boolean;
  sectionId?: string;
}) {
  return (
    <div className="w-full border p-3">
      {sectionId ? (
        <GuideTopic guideId={DASHBOARD_GUIDE_ID} sectionId={sectionId} className="text-sm text-slate-600">
          {label}
        </GuideTopic>
      ) : (
        <p className="text-sm text-slate-600">{label}</p>
      )}
      <p className={`text-2xl font-semibold ${warn ? 'text-red-600' : ''}`}>{value}</p>
    </div>
  );
}

function KpiGrid({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={`grid w-full grid-cols-1 gap-3 ${className ?? ''}`}>{children}</div>;
}

function CardShell({
  href,
  linkLabel,
  children,
}: {
  href: string;
  linkLabel: string;
  children: ReactNode;
}) {
  return (
    <section className="bg-white border p-4">
      <div className="flex justify-end mb-4">
        <Link href={href} className="text-sm text-blue-600">
          {linkLabel}
        </Link>
      </div>
      {children}
    </section>
  );
}

export function FinancialReportCard({
  propertyId,
  currency,
  timeZone,
}: {
  propertyId: Id<'properties'>;
  currency?: string;
  timeZone?: string;
}) {
  const propertyName = usePropertyLabel(propertyId);
  const zone = timeZone?.trim() || 'UTC';
  const [kind, setKind] = useState<CashPeriodKind>('month');
  const [anchor, setAnchor] = useState(() => Date.now());
  const range = useMemo(() => cashPeriodBounds(anchor, kind, zone), [anchor, kind, zone]);
  const label = useMemo(() => cashPeriodLabel(anchor, kind, zone), [anchor, kind, zone]);
  const report = useQuery(api.dashboard.getFinancialReport, {
    propertyId,
    start: range.start,
    end: range.end,
  });

  if (report === undefined) {
    return <section className="bg-white border p-4">Loading P&L…</section>;
  }
  const data = report.data;
  if (!data) {
    return <section className="bg-white border p-4">Could not load the financial report.</section>;
  }

  const money = (value: number) => formatPropertyMoney(value, currency);
  const reportRows: { section: string; line: string; amount: string }[] = [
    { section: 'Revenue', line: 'Rooms', amount: money(data.roomRevenue) },
  ];
  if ('shortStayRevenue' in data) {
    reportRows.push({ section: 'Revenue', line: 'Short stays', amount: money(data.shortStayRevenue) });
  }
  if ('onTheBooksRevenue' in data && data.onTheBooksRevenue > 0) {
    reportRows.push({ section: 'Revenue', line: 'On the books', amount: money(data.onTheBooksRevenue) });
  }
  reportRows.push({ section: 'Revenue', line: 'Beverages', amount: money(data.fnbRevenue) });
  if ('restaurantRevenue' in data && data.restaurantRevenue !== undefined) {
    reportRows.push({ section: 'Revenue', line: 'Restaurant', amount: money(data.restaurantRevenue) });
  }
  reportRows.push({ section: 'Revenue', line: 'Total revenue', amount: money(data.totalRevenue) });
  for (const item of EXPENSE_CATEGORY_OPTIONS) {
    reportRows.push({ section: 'Expenses', line: item.label, amount: money(data.expenses[item.value]) });
  }
  for (const item of data.customExpenses ?? []) {
    reportRows.push({ section: 'Expenses', line: item.name, amount: money(item.amount) });
  }
  reportRows.push(
    { section: 'Expenses', line: 'Total expenses', amount: money(data.totalExpenses) },
    { section: 'Result', line: 'Gross operating profit', amount: money(data.gop) },
    { section: 'Result', line: 'Occupancy', amount: formatPct(data.occupancyRate) },
    { section: 'Result', line: 'ADR', amount: money(data.adr) },
    { section: 'Result', line: 'RevPAR', amount: money(data.revpar) },
    { section: 'Result', line: 'TRevPAR', amount: money(data.trevpar) },
    { section: 'Result', line: 'GOPPAR', amount: money(data.goppar) },
    { section: 'Result', line: 'GOP margin', amount: formatPct(data.gopMargin) },
    { section: 'Result', line: 'Labor cost', amount: formatPct(data.laborCostPct) },
    { section: 'Result', line: 'Room nights sold', amount: String(data.roomsSoldNights) },
    { section: 'Result', line: 'Available room nights', amount: String(data.availableRoomNights) },
  );
  const metrics: ReportMetric[] = [
    { label: 'Rooms', value: money(data.roomRevenue), amount: data.roomRevenue, tone: 'green' },
  ];
  if ('shortStayRevenue' in data) {
    metrics.push({ label: 'Short stays', value: money(data.shortStayRevenue), amount: data.shortStayRevenue, tone: 'teal' });
  }
  metrics.push({ label: 'Beverages', value: money(data.fnbRevenue), amount: data.fnbRevenue, tone: 'blue' });
  if ('restaurantRevenue' in data && data.restaurantRevenue !== undefined) {
    metrics.push({ label: 'Restaurant', value: money(data.restaurantRevenue), amount: data.restaurantRevenue, tone: 'amber' });
  }
  metrics.push(
    { label: 'Total revenue', value: money(data.totalRevenue), tone: 'green' },
    { label: 'Total expenses', value: money(data.totalExpenses), amount: data.totalExpenses, tone: 'red' },
    { label: 'Gross operating profit', value: money(data.gop), amount: data.gop, tone: data.gop < 0 ? 'red' : 'navy' },
    { label: 'Occupancy', value: formatPct(data.occupancyRate), tone: 'blue' },
    { label: 'ADR', value: money(data.adr), tone: 'slate' },
    { label: 'RevPAR', value: money(data.revpar), tone: 'teal' },
  );

  return (
    <section className="border p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
        <div className="flex flex-wrap items-center gap-2">
        {CASH_PERIOD_KINDS.map((periodKind) => (
          <Button
            key={periodKind}
            size="sm"
            variant={kind === periodKind ? 'dark' : 'outline-dark'}
            onClick={() => {
              setKind(periodKind);
              setAnchor(Date.now());
            }}
          >
            {periodKind.charAt(0).toUpperCase() + periodKind.slice(1)}
          </Button>
        ))}
        <Button
          size="sm"
          variant="outline-dark"
          onClick={() => setAnchor(shiftCashPeriodAnchor(anchor, kind, zone, -1))}
        >
          Previous
        </Button>
        <span className="px-2 font-medium">{label}</span>
        <Button
          size="sm"
          variant="outline-dark"
          onClick={() => setAnchor(shiftCashPeriodAnchor(anchor, kind, zone, 1))}
        >
          Next
        </Button>
        <Button size="sm" variant="outline-secondary" onClick={() => setAnchor(Date.now())}>
          Today
        </Button>
        </div>
        <ExportBar
          title="Financial report"
          filename="financial-report"
          propertyName={propertyName}
          period={label}
          context="Profit and loss, occupancy, and rate"
          metrics={metrics}
          rows={reportRows}
          columns={[
            { label: 'Section', value: (row) => row.section },
            { label: 'Line', value: (row) => row.line },
            { label: 'Amount', value: (row) => row.amount },
          ]}
        />
      </div>

      <div className="mb-6 flex min-w-0 flex-col gap-4 lg:grid lg:grid-cols-3">
        <RevenueExpenditureChart
          propertyId={propertyId}
          currency={currency}
          timeZone={zone}
          kind={kind}
          anchor={anchor}
          periodStart={range.start}
          periodEnd={range.end}
        />
        <RevenueMixChart
          currency={currency}
          roomRevenue={data.roomRevenue}
          shortStayRevenue={data.shortStayRevenue}
          fnbRevenue={data.fnbRevenue}
          restaurantRevenue={data.restaurantRevenue}
        />
        <ExpenditureMixChart
          currency={currency}
          expenses={data.expenses}
          customExpenses={data.customExpenses ?? []}
        />
      </div>

      <KpiGrid className="mb-6 md:grid-cols-2 lg:grid-cols-3">
        <Kpi sectionId="occupancy" label="Occupancy" value={formatPct(data.occupancyRate)} />
        <Kpi sectionId="adr" label="ADR (Average Daily Rate)" value={money(data.adr)} />
        <Kpi sectionId="revpar" label="RevPAR (Revenue Per Available Room)" value={money(data.revpar)} />
        <Kpi sectionId="trevpar" label="TRevPAR (Total Revenue Per Available Room)" value={money(data.trevpar)} />
        <Kpi sectionId="gop" label="GOP (Gross Operating Profit)" value={money(data.gop)} warn={data.gop < 0} />
        <Kpi sectionId="goppar" label="GOPPAR (Gross Operating Profit Per Available Room)" value={money(data.goppar)} warn={data.goppar < 0} />
      </KpiGrid>
      <p className="text-sm text-slate-600 mb-4">
        {data.roomsSoldNights} room nights sold · {data.availableRoomNights} available
        ({data.sellableRooms} sellable rooms × {data.nights} nights) ·{' '}
        <GuideTopic guideId={DASHBOARD_GUIDE_ID} sectionId="gop-margin" className="text-sm text-slate-600">
          GOP margin
        </GuideTopic>{' '}
        {formatPct(data.gopMargin)}
        ·{' '}
        <GuideTopic guideId={DASHBOARD_GUIDE_ID} sectionId="labor" className="text-sm text-slate-600">
          Labor cost
        </GuideTopic>{' '}
        {formatPct(data.laborCostPct)}
        {' · '}
        <Link href="/admin/expenses" className="text-blue-600">
          Expenses ledger
        </Link>
      </p>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 text-sm">
        <div>
          <h4 className="mb-2 font-semibold">Revenue</h4>
          <table className="w-full border">
            <tbody>
              <tr className="border-t">
                <td className="p-2">Rooms</td>
                <td className="p-2 text-right">{money(data.roomRevenue)}</td>
              </tr>
              {'shortStayRevenue' in data && (
                <tr className="border-t">
                  <td className="p-2">Short stays</td>
                  <td className="p-2 text-right">{money(data.shortStayRevenue)}</td>
                </tr>
              )}
              {'onTheBooksRevenue' in data && data.onTheBooksRevenue > 0 && (
                <tr className="border-t">
                  <td className="p-2">On the books</td>
                  <td className="p-2 text-right">{money(data.onTheBooksRevenue)}</td>
                </tr>
              )}
              <tr className="border-t">
                <td className="p-2">Beverages</td>
                <td className="p-2 text-right">{money(data.fnbRevenue)}</td>
              </tr>
              {'restaurantRevenue' in data && data.restaurantRevenue !== undefined && (
                <tr className="border-t">
                  <td className="p-2">Restaurant</td>
                  <td className="p-2 text-right">{money(data.restaurantRevenue)}</td>
                </tr>
              )}
              <tr className="border-t font-semibold">
                <td className="p-2">Total revenue</td>
                <td className="p-2 text-right">{money(data.totalRevenue)}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <div>
          <h4 className="mb-2 font-semibold text-red-600">Expenses</h4>
          <table className="w-full border">
            <tbody>
              {EXPENSE_CATEGORY_OPTIONS.map((item) => (
                <tr key={item.value} className="border-t">
                  <td className="p-2 text-red-600">{item.label}</td>
                  <td className="p-2 text-right text-red-600">{money(data.expenses[item.value])}</td>
                </tr>
              ))}
              {(data.customExpenses ?? []).map((item) => (
                <tr key={item.name} className="border-t">
                  <td className="p-2 text-red-600">{item.name}</td>
                  <td className="p-2 text-right text-red-600">{money(item.amount)}</td>
                </tr>
              ))}
              <tr className="border-t font-semibold">
                <td className="p-2 text-red-600">Total expenses</td>
                <td className="p-2 text-right text-red-600">{money(data.totalExpenses)}</td>
              </tr>
              <tr className="border-t font-semibold">
                <td className="p-2">Gross operating profit</td>
                <td className={`p-2 text-right ${data.gop < 0 ? 'text-red-600' : ''}`}>{money(data.gop)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <SalesByDayChart
        propertyId={propertyId}
        start={range.start}
        end={range.end}
        currency={currency}
      />
    </section>
  );
}

export function RoomsCard({ propertyId }: { propertyId: Id<'properties'> }) {
  const snapshot = useQuery(api.dashboard.getRoomsSnapshot, { propertyId });
  if (snapshot === undefined) {
    return <section className="border p-4">Loading rooms…</section>;
  }
  const data = snapshot.data;
  if (!data) {
    return null;
  }

  return (
    <CardShell href="/admin/room-management/reservation" linkLabel="Reservations">
      <KpiGrid className="mb-4 md:grid-cols-2 lg:grid-cols-4">
        <Kpi label="Available" value={data.roomCounts.available} />
        <Kpi label="Occupied" value={data.roomCounts.occupied} />
        <Kpi label="In house" value={data.inHouse} />
        <Kpi label="Arrivals" value={data.arrivalCount} />
      </KpiGrid>
      <p className="text-sm text-slate-600 mb-2">
        Out of order {data.roomCounts.outOfOrder} · Maintenance {data.roomCounts.maintenance} · Departures {data.departureCount}
      </p>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-sm">
        <div>
          <p className="font-medium mb-1">Today’s arrivals</p>
          {data.arrivals.length === 0 ? (
            <p className="text-slate-600">None</p>
          ) : (
            <ul className="space-y-1">
              {data.arrivals.map((row) => (
                <li key={row._id}>
                  {row.confirmationNumber} · {row.guestLastName} · Room {row.roomNumber}
                </li>
              ))}
            </ul>
          )}
        </div>
        <div>
          <p className="font-medium mb-1">Today’s departures</p>
          {data.departures.length === 0 ? (
            <p className="text-slate-600">None</p>
          ) : (
            <ul className="space-y-1">
              {data.departures.map((row) => (
                <li key={row._id}>
                  {row.confirmationNumber} · {row.guestLastName} · Room {row.roomNumber}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
      <Link href="/admin/room-management/room" className="inline-block mt-3 text-sm text-blue-600">
        Rooms
      </Link>
    </CardShell>
  );
}

export function HousekeepingCard({ propertyId }: { propertyId: Id<'properties'> }) {
  const snapshot = useQuery(api.dashboard.getHousekeepingSnapshot, { propertyId });
  if (snapshot === undefined) {
    return <section className="border p-4">Loading housekeeping…</section>;
  }
  const data = snapshot.data;
  if (!data) {
    return null;
  }

  return (
    <CardShell href="/admin/room-management/housekeeping-task" linkLabel="Board">
      <KpiGrid className="mb-4 md:grid-cols-3">
        <Kpi label="Open" value={data.open} />
        <Kpi label="Overdue" value={data.overdue} warn={data.overdue > 0} />
        <Kpi label="Unassigned" value={data.unassigned} />
      </KpiGrid>
      {data.overdueTitles.length === 0 ? (
        <p className="text-sm text-slate-600">No overdue tasks.</p>
      ) : (
        <ul className="text-sm space-y-1">
          {data.overdueTitles.map((row) => (
            <li key={row._id} className="text-red-600">
              {row.taskType} — Room {row.roomNumber} · {formatWhen(row.dueAt)}
            </li>
          ))}
        </ul>
      )}
    </CardShell>
  );
}

export function InventoryCard({
  propertyId,
  currency,
}: {
  propertyId: Id<'properties'>;
  currency?: string;
}) {
  const dashboard = useQuery(api.inventoryItems.getInventoryDashboard, { propertyId });
  if (dashboard === undefined) {
    return <section className="border p-4">Loading inventory…</section>;
  }
  const data = dashboard.data;
  if (!dashboard.success || !data) {
    return null;
  }

  return (
    <CardShell href="/admin/inventory-management" linkLabel="Inventory hub">
      <KpiGrid className="md:grid-cols-2 lg:grid-cols-4">
        <Kpi label="Active items" value={data.activeItemCount} />
        <Kpi label="On-hand value" value={formatPropertyMoney(data.stockValue, currency)} />
        <Kpi label="Low stock" value={data.lowStockCount} warn={data.lowStockCount > 0} />
        <Kpi label="Open POs" value={data.openPoCount} />
      </KpiGrid>
    </CardShell>
  );
}

export function FnBCard({
  propertyId,
  currency,
  canReadInventory,
}: {
  propertyId: Id<'properties'>;
  currency?: string;
  canReadInventory: boolean;
}) {
  const { roles, isLoading: rolesLoading } = usePermissions();
  const showGrossProfit = !rolesLoading && !isWaiterView(roles);
  const snapshot = useQuery(api.dashboard.getFnBTodaySnapshot, { propertyId });
  const alerts = useQuery(
    api.reorderAlerts.getOpenReorderAlerts,
    canReadInventory ? { propertyId } : 'skip',
  );
  if (snapshot === undefined || (canReadInventory && alerts === undefined)) {
    return <section className="bg-white border p-4">Loading beverages…</section>;
  }
  const data = snapshot.data;
  if (!data) {
    return null;
  }

  return (
    <CardShell href="/admin/bar-management/pos" linkLabel="Beverage POS">
      <KpiGrid className="md:grid-cols-2 lg:grid-cols-6">
        <Kpi label={data.revenueSource === 'bar' ? 'Qty sold' : 'POS qty sold'} value={data.totalQtySold} />
        <Kpi label={data.revenueSource === 'bar' ? 'Revenue' : 'POS revenue'} value={formatPropertyMoney(data.totalRevenue, currency)} />
        {showGrossProfit && (
          <Kpi label="Gross profit" value={formatPropertyMoney(data.grossProfit ?? (data.totalRevenue - (data.totalCogs ?? 0)), currency)} />
        )}
        <Kpi label="Waste & comps" value={(data.totalWasteQty ?? 0) + (data.totalCompQty ?? 0)} />
        <Kpi label="Open stock logs" value={data.openLogCount} />
        <Kpi
          label="Reorder alerts"
          value={canReadInventory ? (alerts?.data?.length ?? 0) : '—'}
          warn={Boolean(alerts?.data?.length)}
        />
      </KpiGrid>
    </CardShell>
  );
}

export function RestaurantCard({
  propertyId,
  currency,
}: {
  propertyId: Id<'properties'>;
  currency?: string;
}) {
  const snapshot = useQuery(api.dashboard.getRestaurantTodaySnapshot, { propertyId });
  if (snapshot === undefined) {
    return <section className="bg-white border p-4">Loading restaurant…</section>;
  }
  const data = snapshot.data;
  if (!data) {
    return null;
  }

  return (
    <CardShell href="/admin/restaurant" linkLabel="Restaurant hub">
      <KpiGrid className="md:grid-cols-2 lg:grid-cols-4">
        <Kpi label="Revenue today" value={formatPropertyMoney(data.revenue, currency)} />
        <Kpi label="Food cost %" value={`${data.foodCostPercent.toFixed(1)}%`} />
        <Kpi label="Open checks" value={data.openOrders} />
        <Kpi label="Tables occupied" value={data.occupiedTables} />
      </KpiGrid>
    </CardShell>
  );
}

export function BillingCard({
  propertyId,
  currency,
}: {
  propertyId: Id<'properties'>;
  currency?: string;
}) {
  const dashboard = useQuery(api.billing.listDashboard, { propertyId });
  if (dashboard === undefined) {
    return <section className="border p-4">Loading billing…</section>;
  }
  const data = dashboard.data;
  if (!data) {
    return null;
  }

  const overdue = data.overdue ?? [];
  const dueThisWeek = data.dueThisWeek ?? [];

  return (
    <CardShell href="/admin/billing" linkLabel="Billing hub">
      <KpiGrid className="mb-4 md:grid-cols-3">
        <Kpi label="Accounts" value={data.accountCount} />
        <Kpi label="Overdue" value={overdue.length} warn={overdue.length > 0} />
        <Kpi label="Due this week" value={dueThisWeek.length} />
      </KpiGrid>
      {overdue.slice(0, 3).length > 0 && (
        <ul className="text-sm space-y-1 mb-4">
          {overdue.slice(0, 3).map((row) => (
            <li key={row._id} className="text-red-600">
              {row.accountName} · {formatPropertyMoney(row.amount, currency)}
            </li>
          ))}
        </ul>
      )}
      <BillingCharts propertyId={propertyId} currency={currency} />
    </CardShell>
  );
}

export function MaintenanceReminders({ propertyId }: { propertyId: Id<'properties'> }) {
  const reminders = useQuery(api.maintenanceOrders.getMaintenanceReminders, { propertyId });
  if (!reminders || reminders.length === 0) return null;

  return (
    <div className="mb-4 border border-amber-300 bg-amber-50 p-3">
      <p className="font-semibold text-amber-900 mb-2">Maintenance reminders</p>
      <ul className="text-sm space-y-1">
        {reminders.map((reminder) => (
          <li key={reminder._id}>
            <Link href={`/admin/maintenance/edit?order_id=${reminder._id}`} className="font-medium">
              {reminder.title}
            </Link>
            {' · '}
            {intervalLabel(reminder.intervalMonths)}
            {' · '}
            {new Date(reminder.scheduledDate).toLocaleDateString()}
            {' · '}
            {reminderPhrase(reminder.daysUntil)}
          </li>
        ))}
      </ul>
    </div>
  );
}
