'use client'

import React, { useState } from 'react';
import { useQuery } from 'convex/react';
import { Button } from '../../../../shared/button';
import { api } from '../../../../convex/_generated/api';
import { Id } from '../../../../convex/_generated/dataModel';
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  Title,
  Tooltip,
  Legend,
  ArcElement,
  BarElement,
} from 'chart.js';
import { Line, Pie, Bar } from 'react-chartjs-2';
import { formatPropertyMoney } from '../../inventory-management/components/money';
import { usePermissions } from '../../../../hooks/usePermissions';
import { isWaiterView } from '../../../../lib/staff-scope';
import { GuideTopic, openPageGuide } from '../../../../shared/pageGuide';
import { BAR_HUB_GUIDE_ID } from './barManagementPageGuide';
import { ExportBar, usePropertyLabel } from '../../../../shared/exportBar';
import type { ExportColumn, ReportMetric } from '../../../../lib/tableExport';

// Register Chart.js components
ChartJS.register(
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  BarElement,
  Title,
  Tooltip,
  Legend,
  ArcElement
);

const CHART_TABS = [
  'Bar Performance',
  'Top Performers',
  'Revenue Trend',
  'Sales by Category',
  'Beverage Sales',
  'SKU Performance',
] as const;

const METRIC_TABS = [
  { id: 'sales', label: 'Sales', hint: 'Revenue, cost, and quantity from stock-sheet sales' },
  { id: 'employee', label: 'Employee', hint: 'Staff with sales, and revenue per waiter-shift' },
  { id: 'store', label: 'Store', hint: 'Reorder alerts and the latest central-store count' },
  { id: 'employee-related', label: 'Employee related', hint: 'Stock-sheet close-out and requests staff still have open' },
] as const;

type MetricTab = (typeof METRIC_TABS)[number]['id'];

const PERIODS = [
  { id: 'daily', label: 'Daily' },
  { id: 'weekly', label: 'Weekly' },
  { id: 'monthly', label: 'Monthly' },
  { id: 'yearly', label: 'Yearly' },
  { id: 'yoy', label: 'YoY' },
] as const;

type PeriodView = (typeof PERIODS)[number]['id'];

interface SalesSummaryChartsProps {
  currentPropertyId: Id<'properties'>;
  currency?: string;
}

const CHART_GUIDE_SECTION = {
  'Bar Performance': 'bar-performance',
  'Top Performers': 'top-performers',
  'Revenue Trend': 'revenue-trend',
  'Sales by Category': 'sales-by-category',
  'Beverage Sales': 'beverage-sales',
} as const;

function chartGuideSection(tab: (typeof CHART_TABS)[number]) {
  if (tab === 'SKU Performance') return null;
  return CHART_GUIDE_SECTION[tab];
}

function MetricLabel({
  sectionId,
  className,
  children,
}: {
  sectionId: string;
  className?: string;
  children: string;
}) {
  return (
    <GuideTopic guideId={BAR_HUB_GUIDE_ID} sectionId={sectionId} className={className}>
      {children}
    </GuideTopic>
  );
}

function periodCaption(period: PeriodView, dateKey: string, periodKey: string) {
  if (period === 'daily') return `Showing ${dateKey}`;
  if (period === 'weekly') return `Showing the week containing ${dateKey}`;
  if (period === 'monthly') return `Showing ${periodKey || dateKey.slice(0, 7)}`;
  if (period === 'yearly') return `Showing ${periodKey || dateKey.slice(0, 4)}`;
  return `Year to date through ${dateKey}`;
}

const SalesSummaryCharts: React.FC<SalesSummaryChartsProps> = ({ currentPropertyId, currency }) => {
  const propertyName = usePropertyLabel(currentPropertyId);
  const { roles, isLoading: rolesLoading } = usePermissions();
  const showGrossProfit = !rolesLoading && !isWaiterView(roles);
  const [periodType, setPeriodType] = useState<PeriodView>('daily');
  const [metricTab, setMetricTab] = useState<MetricTab>('sales');
  const [tab, setTab] = useState<(typeof CHART_TABS)[number]>('Bar Performance');
  const [pickedDate, setPickedDate] = useState('');
  const summaryPeriod = periodType === 'yoy' ? 'yearly' : periodType;
  const dateArg = pickedDate ? { dateKey: pickedDate } : {};
  
  // Fetch sales data
  const salesByBarData = useQuery(api.salesSummaries.getSalesByBarPeriod, {
    propertyId: currentPropertyId,
    periodType: summaryPeriod,
    limit: 10,
    ...dateArg,
  });

  const salesByUserData = useQuery(api.salesSummaries.getSalesByUserPeriod, {
    propertyId: currentPropertyId,
    periodType: summaryPeriod,
    limit: 10,
    ...dateArg,
  });

  const salesData = useQuery(
    api.salesSummaries.getRevenueTrend,
    periodType === 'yoy'
      ? 'skip'
      : {
          propertyId: currentPropertyId,
          periodType: summaryPeriod,
          limit: periodType === 'yearly' ? 5 : 7,
          ...dateArg,
        },
  );

  const yoyOverview = useQuery(
    api.salesSummaries.getYearOnYearOverview,
    periodType === 'yoy' ? { propertyId: currentPropertyId, ...dateArg } : 'skip',
  );

  const salesByBeverageData = useQuery(
    api.salesSummaries.getSalesByBeveragePeriod,
    tab === 'Beverage Sales' || tab === 'Sales by Category'
      ? {
          propertyId: currentPropertyId,
          periodType: summaryPeriod,
          ...(tab === 'Beverage Sales' ? { limit: 12 } : {}),
          ...dateArg,
        }
      : 'skip',
  );

  const health = useQuery(api.barHealth.getBarHealthMetrics, {
    propertyId: currentPropertyId,
    periodType,
    ...dateArg,
  });

  const formatCurrency = (value: number) => formatPropertyMoney(value, currency);

  const formatPercent = (value: number) => `${Math.round(value * 100)}%`;

  const formatYoY = (value: number | null | undefined) => {
    if (value === null || value === undefined) return 'No prior-year data';
    const sign = value > 0 ? '+' : '';
    return `${sign}${Math.round(value * 100)}% vs last year YTD`;
  };

  const formatAgeHours = (hours: number | null) => {
    if (hours === null) return '—';
    if (hours < 1) return '<1h';
    if (hours < 48) return `${hours}h`;
    return `${Math.floor(hours / 24)}d`;
  };

  // Prepare data for bar performance chart
  const barPerformanceChartData = salesByBarData?.success && salesByBarData.data ? {
    labels: salesByBarData.data.map(item => item.bar?.name || 'Unknown Bar'),
    datasets: [
      {
        label: 'Revenue',
        data: salesByBarData.data.map(item => item.totalRevenue),
        backgroundColor: 'rgba(59, 130, 246, 0.6)',
        borderColor: 'rgba(59, 130, 246, 1)',
        borderWidth: 1,
      },
      {
        label: 'Quantity Sold',
        data: salesByBarData.data.map(item => item.totalQtySold),
        backgroundColor: 'rgba(16, 185, 129, 0.6)',
        borderColor: 'rgba(16, 185, 129, 1)',
        borderWidth: 1,
        yAxisID: 'y1',
      },
    ],
  } : null;

  // Prepare data for user performance chart
  const userPerformanceChartData = salesByUserData?.success && salesByUserData.data ? {
    labels: salesByUserData.data.map(item => item.user?.name || 'Unknown User'),
    datasets: [
      {
        label: 'Revenue',
        data: salesByUserData.data.map(item => item.totalRevenue),
        backgroundColor: 'rgba(139, 92, 246, 0.6)',
        borderColor: 'rgba(139, 92, 246, 1)',
        borderWidth: 1,
      },
    ],
  } : null;

  // Prepare data for revenue trend chart
  const yoyTrend = yoyOverview?.success ? yoyOverview.data : null;
  const revenueTrendChartData = yoyTrend
    ? {
        labels: yoyTrend.monthly.map((item) => item.label),
        datasets: [
          {
            label: String(yoyTrend.thisYear),
            data: yoyTrend.monthly.map((item) => item.currentRevenue),
            borderColor: 'rgba(251, 146, 60, 1)',
            backgroundColor: 'rgba(251, 146, 60, 0.1)',
            tension: 0.4,
            fill: false,
          },
          {
            label: String(yoyTrend.lastYear),
            data: yoyTrend.monthly.map((item) => item.previousRevenue),
            borderColor: 'rgba(59, 130, 246, 1)',
            backgroundColor: 'rgba(59, 130, 246, 0.1)',
            tension: 0.4,
            fill: false,
          },
        ],
      }
    : salesData?.success && salesData.data
      ? {
          labels: salesData.data.map((item) => item.periodKey),
          datasets: [
            {
              label: periodType === 'yearly' ? 'Yearly Revenue' : 'Revenue Trend',
              data: salesData.data.map((item) => item.totalRevenue),
              borderColor: 'rgba(251, 146, 60, 1)',
              backgroundColor: 'rgba(251, 146, 60, 0.1)',
              tension: 0.4,
              fill: true,
            },
          ],
        }
      : null;

  // Prepare data for beverage category pie chart
  const beverageCategoryData = salesByBeverageData?.success && salesByBeverageData.data ? {
    labels: [...new Set(salesByBeverageData.data.map(item => item.beverage?.category).filter(Boolean))],
    datasets: [
      {
        data: [...new Set(salesByBeverageData.data.map(item => item.beverage?.category).filter(Boolean))].map(category => {
          return salesByBeverageData.data
            .filter(item => item.beverage?.category === category)
            .reduce((sum, item) => sum + item.totalRevenue, 0);
        }),
        backgroundColor: [
          'rgba(239, 68, 68, 0.6)',
          'rgba(59, 130, 246, 0.6)',
          'rgba(16, 185, 129, 0.6)',
          'rgba(251, 146, 60, 0.6)',
          'rgba(139, 92, 246, 0.6)',
          'rgba(236, 72, 153, 0.6)',
        ],
        borderColor: [
          'rgba(239, 68, 68, 1)',
          'rgba(59, 130, 246, 1)',
          'rgba(16, 185, 129, 1)',
          'rgba(251, 146, 60, 1)',
          'rgba(139, 92, 246, 1)',
          'rgba(236, 72, 153, 1)',
        ],
        borderWidth: 1,
      },
    ],
  } : null;

  const beverageSalesChartData = salesByBeverageData?.success && salesByBeverageData.data?.length
    ? {
        labels: salesByBeverageData.data.map((item) => {
          const name = item.beverage?.name || 'Unknown';
          const size = item.beverage?.size ? ` (${item.beverage.size})` : '';
          return `${name}${size}`;
        }),
        datasets: [
          {
            label: 'Revenue',
            data: salesByBeverageData.data.map((item) => item.totalRevenue),
            backgroundColor: 'rgba(59, 130, 246, 0.6)',
            borderColor: 'rgba(59, 130, 246, 1)',
            borderWidth: 1,
          },
          {
            label: 'Quantity Sold',
            data: salesByBeverageData.data.map((item) => item.totalQtySold),
            backgroundColor: 'rgba(16, 185, 129, 0.6)',
            borderColor: 'rgba(16, 185, 129, 1)',
            borderWidth: 1,
            yAxisID: 'y1',
          },
        ],
      }
    : null;

  const chartOptions = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: {
        position: 'top' as const,
      },
      title: {
        display: false,
      },
    },
    scales: barPerformanceChartData ? {
      y: {
        type: 'linear' as const,
        display: true,
        position: 'left' as const,
        title: {
          display: true,
          text: 'Revenue',
        },
        ticks: {
          callback: (value: number) => formatCurrency(value),
        },
      },
      y1: {
        type: 'linear' as const,
        display: true,
        position: 'right' as const,
        title: {
          display: true,
          text: 'Quantity',
        },
        grid: {
          drawOnChartArea: false,
        },
      },
    } : undefined,
  };

  const beverageSalesChartOptions = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: {
        position: 'top' as const,
      },
      title: {
        display: false,
      },
      tooltip: {
        callbacks: {
          label: (context: { dataset: { label?: string }; parsed: { y: number | null } }) => {
            const label = context.dataset.label || '';
            const value = context.parsed.y ?? 0;
            if (label === 'Revenue') return `${label}: ${formatCurrency(value)}`;
            return `${label}: ${value.toLocaleString()}`;
          },
        },
      },
    },
    scales: {
      y: {
        type: 'linear' as const,
        display: true,
        position: 'left' as const,
        title: {
          display: true,
          text: 'Revenue',
        },
        ticks: {
          callback: (value: number | string) => formatCurrency(Number(value)),
        },
      },
      y1: {
        type: 'linear' as const,
        display: true,
        position: 'right' as const,
        title: {
          display: true,
          text: 'Quantity',
        },
        grid: {
          drawOnChartArea: false,
        },
      },
    },
  };

  const lineChartOptions = {
    ...chartOptions,
    scales: {
      y: {
        title: {
          display: true,
          text: 'Revenue',
        },
        ticks: {
          callback: (value: number) => formatCurrency(value),
        },
      },
    },
  };

  const salesReady = salesByBarData?.success === true;
  const viewDate = salesReady ? salesByBarData.dateKey : pickedDate;
  const propertyToday = salesReady ? salesByBarData.today : '';
  const salesLoading =
    salesByBarData === undefined ||
    salesByUserData === undefined ||
    (periodType === 'yoy' ? yoyOverview === undefined : salesData === undefined);

  const salesPeriod = viewDate
    ? periodCaption(periodType, viewDate, salesReady ? salesByBarData.periodKey : '')
    : 'Loading period';
  const dateControl = (
    <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div>
        <h2 className="text-lg font-semibold text-gray-800">Performance</h2>
        {viewDate && (
          <p className="text-sm text-gray-500">
            {periodCaption(periodType, viewDate, salesReady ? salesByBarData.periodKey : '')}
          </p>
        )}
      </div>
      <div className="flex items-end gap-2">
        <div className="w-44">
          <label className="block text-sm mb-1" htmlFor="bar-sales-date">
            Date
          </label>
          <input
            id="bar-sales-date"
            type="date"
            className="w-full px-3 py-2 border border-gray-300 rounded-md"
            value={viewDate}
            max={propertyToday || undefined}
            onChange={(event) => {
              const next = event.target.value;
              if (!next || (propertyToday && next >= propertyToday)) {
                setPickedDate('');
                return;
              }
              setPickedDate(next);
            }}
          />
        </div>
        {pickedDate && (
          <Button type="button" variant="outline-dark" onClick={() => setPickedDate('')}>
            Today
          </Button>
        )}
      </div>
    </div>
  );

  const chartExport = salesChartExport({
    tab,
    showGrossProfit,
    formatCurrency,
    bars: salesByBarData?.success ? salesByBarData.data : [],
    users: salesByUserData?.success ? salesByUserData.data : [],
    beverages: salesByBeverageData?.success ? salesByBeverageData.data ?? [] : [],
    trend: salesData?.success ? salesData.data : [],
    yoy: yoyTrend,
    topSkus: health?.topSkus ?? [],
    bottomSkus: health?.bottomSkus ?? [],
  });

  if (salesLoading) {
    return (
      <div className="w-full">
        {dateControl}
        <div className="w-full p-4 text-center">
          <p>Loading sales summary data...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full">
      {dateControl}
      <div className="mb-6">
        <div className="flex gap-1 overflow-x-auto border-b" role="tablist" aria-label="Performance metrics">
          {METRIC_TABS.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={metricTab === item.id}
              className={`shrink-0 border-b-2 px-3 py-2 text-sm ${
                metricTab === item.id
                  ? 'border-slate-900 font-medium text-slate-900'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
              onClick={() => setMetricTab(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>
        <p className="mt-3 text-sm text-gray-500">
          {METRIC_TABS.find((item) => item.id === metricTab)?.hint}
        </p>
      {metricTab === 'sales' && (
        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3" role="tabpanel">
        <div className="bg-blue-50 p-4 rounded-lg border border-blue-200">
          <MetricLabel sectionId="total-revenue" className="text-sm text-blue-600 font-medium">
            Total Revenue
          </MetricLabel>
          <p className="text-xs text-gray-500 mt-1">From bar stock sales</p>
          <div className="text-xl font-bold text-blue-800">
            {formatCurrency(
              periodType === 'yoy'
                ? yoyTrend?.current.totalRevenue || 0
                : salesByBarData.data?.reduce((sum, item) => sum + item.totalRevenue, 0) || 0
            )}
          </div>
          {periodType === 'yoy' && (
            <div className={`text-xs mt-1 ${
              (yoyTrend?.revenueChange ?? 0) >= 0 ? 'text-green-700' : 'text-red-700'
            }`}>
              {formatYoY(yoyTrend?.revenueChange)}
            </div>
          )}
        </div>
        {showGrossProfit && (
        <div className="bg-emerald-50 p-4 rounded-lg border border-emerald-200">
          <MetricLabel sectionId="gross-profit" className="text-sm text-emerald-600 font-medium">
            Gross Profit
          </MetricLabel>
          <div className="text-xl font-bold text-emerald-800">
            {formatCurrency(
              periodType === 'yoy'
                ? (yoyTrend?.current.totalRevenue || 0) - (yoyTrend?.current.totalCogs || 0)
                : (salesByBarData.data?.reduce((sum, item) => sum + item.totalRevenue, 0) || 0)
                  - (salesByBarData.data?.reduce((sum, item) => sum + (item.totalCogs ?? 0), 0) || 0)
            )}
          </div>
          {periodType === 'yoy' && (
            <div className={`text-xs mt-1 ${
              (yoyTrend?.profitChange ?? 0) >= 0 ? 'text-green-700' : 'text-red-700'
            }`}>
              {formatYoY(yoyTrend?.profitChange)}
            </div>
          )}
        </div>
        )}
        <div className="bg-teal-50 p-4 rounded-lg border border-teal-200">
          <MetricLabel sectionId="pour-cost" className="text-sm text-teal-600 font-medium">
            Pour cost %
          </MetricLabel>
          <div className="text-xl font-bold text-teal-800">
            {(() => {
              const revenue = periodType === 'yoy'
                ? yoyTrend?.current.totalRevenue || 0
                : salesByBarData.data?.reduce((sum, item) => sum + item.totalRevenue, 0) || 0;
              const cogs = periodType === 'yoy'
                ? yoyTrend?.current.totalCogs || 0
                : salesByBarData.data?.reduce((sum, item) => sum + (item.totalCogs ?? 0), 0) || 0;
              if (revenue === 0) return '—';
              return `${Math.round((cogs / revenue) * 100)}%`;
            })()}
          </div>
          <div className="text-xs text-gray-600 mt-1">
            {formatCurrency(
              periodType === 'yoy'
                ? yoyTrend?.current.totalCogs || 0
                : salesByBarData.data?.reduce((sum, item) => sum + (item.totalCogs ?? 0), 0) || 0
            )} COGS · margin{' '}
            {(() => {
              const revenue = periodType === 'yoy'
                ? yoyTrend?.current.totalRevenue || 0
                : salesByBarData.data?.reduce((sum, item) => sum + item.totalRevenue, 0) || 0;
              const cogs = periodType === 'yoy'
                ? yoyTrend?.current.totalCogs || 0
                : salesByBarData.data?.reduce((sum, item) => sum + (item.totalCogs ?? 0), 0) || 0;
              if (revenue === 0) return '—';
              return `${Math.round(((revenue - cogs) / revenue) * 100)}%`;
            })()}
          </div>
        </div>
        <div className="bg-rose-50 p-4 rounded-lg border border-rose-200">
          <MetricLabel sectionId="waste-comps" className="text-sm text-rose-600 font-medium">
            Waste & comps
          </MetricLabel>
          <div className="text-xl font-bold text-rose-800">
            {(
              periodType === 'yoy'
                ? 0
                : (salesByBarData.data?.reduce((sum, item) => sum + (item.totalWasteQty ?? 0) + (item.totalCompQty ?? 0), 0) || 0)
            ).toLocaleString()}
          </div>
          <div className="text-xs text-gray-600 mt-1">
            Excluded from sales qty / revenue
          </div>
        </div>
        <div className="bg-green-50 p-4 rounded-lg border border-green-200">
          <MetricLabel sectionId="qty-sold" className="text-sm text-green-600 font-medium">
            Total Quantity Sold
          </MetricLabel>
          <div className="text-xl font-bold text-green-800">
            {periodType === 'yoy'
              ? (yoyTrend?.current.totalQtySold || 0).toLocaleString()
              : salesByBarData.data?.reduce((sum, item) => sum + item.totalQtySold, 0).toLocaleString() || '0'}
          </div>
          {periodType === 'yoy' && (
            <div className={`text-xs mt-1 ${
              (yoyTrend?.qtyChange ?? 0) >= 0 ? 'text-green-700' : 'text-red-700'
            }`}>
              {formatYoY(yoyTrend?.qtyChange)}
            </div>
          )}
        </div>
        <div className="bg-purple-50 p-4 rounded-lg border border-purple-200">
          <MetricLabel sectionId="active-bars" className="text-sm text-purple-600 font-medium">
            Active Bars
          </MetricLabel>
          <div className="text-xl font-bold text-purple-800">
            {salesByBarData.data?.length || 0}
          </div>
          <div className="text-xs text-gray-600 mt-1">
            Bars with a sales summary this period
          </div>
        </div>
        </div>
      )}

      {metricTab === 'employee' && (
        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3" role="tabpanel">
        <div className="bg-orange-50 p-4 rounded-lg border border-orange-200">
          <MetricLabel sectionId="active-staff" className="text-sm text-orange-600 font-medium">
            Active Staff
          </MetricLabel>
          <div className="text-xl font-bold text-orange-800">
            {salesByUserData.data?.length || 0}
          </div>
        </div>
        {health === undefined ? (
          <div className="text-sm text-gray-500 sm:col-span-2">Loading health metrics…</div>
        ) : (
          <div className="bg-indigo-50 p-4 rounded-lg border border-indigo-200">
            <MetricLabel sectionId="revenue-per-shift" className="text-sm text-indigo-600 font-medium">
              Revenue / waiter-shift
            </MetricLabel>
            <div className="text-xl font-bold text-indigo-800">
              {formatCurrency(health.revenuePerWaiterShift)}
            </div>
            <div className="text-xs text-gray-600 mt-1">
              {health.waiterShiftCount} waiter-shift{health.waiterShiftCount === 1 ? '' : 's'}
              {periodType === 'yearly' || periodType === 'yoy' ? ' · last 30 days' : ''}
            </div>
          </div>
        )}
        </div>
      )}

      {metricTab === 'store' && (
        health === undefined ? (
          <div className="mt-4 text-sm text-gray-500">Loading health metrics…</div>
        ) : (
        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3" role="tabpanel">
          <div className={`p-4 rounded-lg border ${
            (health.openReorderCount ?? 0) > 0
              ? 'bg-red-50 border-red-200'
              : 'bg-slate-50 border-slate-200'
          }`}>
            <MetricLabel
              sectionId="open-reorders"
              className={`text-sm font-medium ${(health.openReorderCount ?? 0) > 0 ? 'text-red-700' : 'text-slate-600'}`}
            >
              Open reorders
            </MetricLabel>
            <div className={`text-xl font-bold ${(health.openReorderCount ?? 0) > 0 ? 'text-red-900' : 'text-slate-800'}`}>
              {health.openReorderCount ?? '—'}
            </div>
            <div className="text-xs text-gray-600 mt-1">
              {health.openReorderCount === null
                ? 'Needs inventory access'
                : health.oldestReorderAgeHours === null
                  ? 'No open alerts'
                  : `Oldest ${formatAgeHours(health.oldestReorderAgeHours)}`}
            </div>
          </div>
          <div className={`p-4 rounded-lg border ${
            (health.staleReorderCount ?? 0) > 0
              ? 'bg-amber-50 border-amber-200'
              : 'bg-slate-50 border-slate-200'
          }`}>
            <MetricLabel
              sectionId="stale-reorders"
              className={`text-sm font-medium ${(health.staleReorderCount ?? 0) > 0 ? 'text-amber-700' : 'text-slate-600'}`}
            >
              Stale reorders (24h+)
            </MetricLabel>
            <div className={`text-xl font-bold ${(health.staleReorderCount ?? 0) > 0 ? 'text-amber-900' : 'text-slate-800'}`}>
              {health.staleReorderCount ?? '—'}
            </div>
            <div className="text-xs text-gray-600 mt-1">
              Unresolved open or acknowledged alerts
            </div>
          </div>
          <div className={`p-4 rounded-lg border ${
            (health.latestStoreVarianceQty ?? 0) < 0
              ? 'bg-rose-50 border-rose-200'
              : 'bg-slate-50 border-slate-200'
          }`}>
            <MetricLabel
              sectionId="store-variance"
              className={`text-sm font-medium ${(health.latestStoreVarianceQty ?? 0) < 0 ? 'text-rose-700' : 'text-slate-600'}`}
            >
              Store variance
            </MetricLabel>
            <div className={`text-xl font-bold ${(health.latestStoreVarianceQty ?? 0) < 0 ? 'text-rose-900' : 'text-slate-800'}`}>
              {health.latestStoreVarianceQty === null || health.latestStoreVarianceQty === undefined
                ? '—'
                : health.latestStoreVarianceQty > 0
                  ? `+${health.latestStoreVarianceQty}`
                  : health.latestStoreVarianceQty}
            </div>
            <div className="text-xs text-gray-600 mt-1">
              {health.latestStoreCountDateKey
                ? `Latest count ${health.latestStoreCountDateKey}`
                : health.latestStoreVarianceQty === null
                  ? 'Needs inventory access'
                  : 'No posted count yet'}
            </div>
          </div>
        </div>
        )
      )}

      {metricTab === 'employee-related' && (
        health === undefined ? (
          <div className="mt-4 text-sm text-gray-500">Loading health metrics…</div>
        ) : (
        <>
        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3" role="tabpanel">
          <div className={`p-4 rounded-lg border ${
            health.openLogCount > 0
              ? 'bg-yellow-50 border-yellow-200'
              : 'bg-teal-50 border-teal-200'
          }`}>
            <MetricLabel
              sectionId="stock-days"
              className={`text-sm font-medium ${health.openLogCount > 0 ? 'text-yellow-700' : 'text-teal-700'}`}
            >
              Stock days finalized
            </MetricLabel>
            <div className={`text-xl font-bold ${health.openLogCount > 0 ? 'text-yellow-900' : 'text-teal-900'}`}>
              {health.sessionCount === 0
                ? '—'
                : `${health.finalizedSessionCount} / ${health.sessionCount}`}
            </div>
            <div className="text-xs text-gray-600 mt-1">
              {health.sessionCount === 0
                ? 'No stock sessions this period'
                : `${formatPercent(health.finalizeRate)}${
                    health.healthWindowDays && (periodType === 'yearly' || periodType === 'yoy')
                      ? ` · last ${health.healthWindowDays} days`
                      : ''
                  }`}
            </div>
          </div>
          <div className={`p-4 rounded-lg border ${
            (health.openStockRequestCount ?? 0) > 0
              ? 'bg-orange-50 border-orange-200'
              : 'bg-slate-50 border-slate-200'
          }`}>
            <MetricLabel
              sectionId="stock-requests"
              className={`text-sm font-medium ${(health.openStockRequestCount ?? 0) > 0 ? 'text-orange-700' : 'text-slate-600'}`}
            >
              Open stock requests
            </MetricLabel>
            <div className={`text-xl font-bold ${(health.openStockRequestCount ?? 0) > 0 ? 'text-orange-900' : 'text-slate-800'}`}>
              {health.openStockRequestCount ?? '—'}
            </div>
            <div className="text-xs text-gray-600 mt-1">
              {health.openStockRequestCount === null
                ? 'Needs inventory access'
                : (
                  <a href="/admin/bar-management/stock-requests" className="text-blue-700 underline">
                    Review queue
                  </a>
                )}
            </div>
          </div>
        </div>
        {(health.openStockRequests?.length ?? 0) > 0 && (
        <div className="mt-4 border rounded-lg p-4">
          <div className="flex justify-between items-center mb-2">
            <h4 className="font-medium text-sm">Open stock requests</h4>
            <a href="/admin/bar-management/stock-requests" className="text-sm text-blue-700 underline">
              Approve & issue
            </a>
          </div>
          <table className="min-w-full text-sm">
            <thead className="bg-gray-50">
              <tr>
                <th className="p-2 text-left">Waiter</th>
                <th className="p-2 text-left">Bar</th>
                <th className="p-2 text-right">Requested</th>
              </tr>
            </thead>
            <tbody>
              {health.openStockRequests!.map((row) => (
                <tr key={row.requestId} className="border-t">
                  <td className="p-2">{row.waiterName}</td>
                  <td className="p-2">{row.barName}</td>
                  <td className="p-2 text-right whitespace-nowrap">
                    {new Date(row.requestedAt).toLocaleString(undefined, {
                      year: 'numeric',
                      month: 'short',
                      day: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit',
                      second: '2-digit',
                    })}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        )}
        </>
        )
      )}
      </div>

      <div className="mb-3 flex justify-end">
        <ExportBar
          title={chartExport.title}
          filename={chartExport.filename}
          propertyName={propertyName}
          period={salesPeriod}
          context={tab}
          metrics={chartExport.metrics}
          columns={chartExport.columns}
          rows={chartExport.rows}
        />
      </div>
      <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap gap-2">
          {CHART_TABS.map((item) => (
            <Button
              key={item}
              size="sm"
              variant={tab === item ? 'dark' : 'outline-secondary'}
              onClick={() => setTab(item)}
            >
              {item}
            </Button>
          ))}
          {chartGuideSection(tab) && (
            <button
              type="button"
              className="self-center text-sm text-blue-600 underline decoration-dotted underline-offset-2"
              onClick={() => {
                const sectionId = chartGuideSection(tab);
                if (sectionId) openPageGuide(BAR_HUB_GUIDE_ID, sectionId);
              }}
            >
              About this chart
            </button>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          {PERIODS.map((period) => (
            <button
              key={period.id}
              onClick={() => setPeriodType(period.id)}
              className={`px-4 py-2 rounded-md text-sm font-medium transition-colors ${
                periodType === period.id
                  ? 'bg-blue-600 text-white'
                  : 'bg-gray-200 text-gray-700 hover:bg-gray-300'
              }`}
            >
              {period.label}
            </button>
          ))}
        </div>
      </div>

      <div className="bg-white p-4 rounded-lg border border-gray-200">
        {tab === 'Bar Performance' && (
          <div className="h-80">
            {barPerformanceChartData ? (
              <Bar data={barPerformanceChartData} options={chartOptions} />
            ) : (
              <p className="h-full flex items-center justify-center text-gray-500">No bar performance data</p>
            )}
          </div>
        )}
        {tab === 'Top Performers' && (
          <div className="space-y-4">
            <div className="h-72">
              {userPerformanceChartData ? (
                <Bar data={userPerformanceChartData} options={lineChartOptions} />
              ) : (
                <p className="h-full flex items-center justify-center text-gray-500">No performer data</p>
              )}
            </div>
            {health && health.waiters.length > 0 && (
              <div className="overflow-x-auto">
                <table className="min-w-full text-sm">
                  <thead>
                    <tr className="text-left text-gray-500 border-b">
                      <th className="py-2 pr-4 font-medium">Waiter</th>
                      <th className="py-2 pr-4 font-medium">Shifts</th>
                      <th className="py-2 pr-4 font-medium">Revenue</th>
                      <th className="py-2 font-medium">Per shift</th>
                    </tr>
                  </thead>
                  <tbody>
                    {health.waiters.map((waiter) => (
                      <tr key={waiter.userId} className="border-b last:border-0">
                        <td className="py-2 pr-4">{waiter.name}</td>
                        <td className="py-2 pr-4">{waiter.shiftCount || '—'}</td>
                        <td className="py-2 pr-4">{formatCurrency(waiter.totalRevenue)}</td>
                        <td className="py-2 font-medium">{formatCurrency(waiter.revenuePerShift)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
        {tab === 'Revenue Trend' && (
          <div>
            {periodType === 'yoy' && yoyTrend && (
              <p className="text-xs text-gray-500 mb-2">
                {yoyTrend.thisYear} vs {yoyTrend.lastYear} by month. KPI totals compare year-to-date through {yoyTrend.monthly[yoyTrend.throughMonth - 1]?.label}.
              </p>
            )}
            <div className="h-80">
              {revenueTrendChartData ? (
                <Line data={revenueTrendChartData} options={lineChartOptions} />
              ) : (
                <p className="h-full flex items-center justify-center text-gray-500">No revenue trend data</p>
              )}
            </div>
          </div>
        )}
        {tab === 'Sales by Category' && (
          <div className="h-80">
            {beverageCategoryData ? (
              <Pie data={beverageCategoryData} options={{ ...chartOptions, scales: undefined }} />
            ) : salesByBeverageData === undefined ? (
              <p className="h-full flex items-center justify-center text-gray-500">Loading category data...</p>
            ) : (
              <p className="h-full flex items-center justify-center text-gray-500">No category data</p>
            )}
          </div>
        )}
        {tab === 'Beverage Sales' && (
          <div>
            <p className="text-xs text-gray-500 mb-2">
              Top beverages by revenue for the selected period. Compare item revenue (left axis) and quantity sold (right axis).
            </p>
            <div className="h-80">
              {salesByBeverageData === undefined ? (
                <p className="h-full flex items-center justify-center text-gray-500">Loading beverage sales...</p>
              ) : beverageSalesChartData ? (
                <Bar data={beverageSalesChartData} options={beverageSalesChartOptions} />
              ) : (
                <p className="h-full flex items-center justify-center text-gray-500">No beverage sales data</p>
              )}
            </div>
          </div>
        )}
        {tab === 'SKU Performance' && (
          health === undefined ? (
            <p className="h-80 flex items-center justify-center text-gray-500">Loading SKUs…</p>
          ) : health.topSkus.length === 0 ? (
            <p className="h-80 flex items-center justify-center text-gray-500">No SKU data</p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div>
                <h4 className="text-sm font-semibold text-gray-800 mb-3">
                  <MetricLabel sectionId="top-skus" className="text-sm font-semibold text-gray-800">
                    Top SKUs
                  </MetricLabel>
                </h4>
                <ul className="space-y-2">
                  {health.topSkus.map((sku) => (
                    <li key={sku.beverageId} className="flex justify-between gap-4 border-b border-gray-100 pb-2">
                      <div>
                        <div className="font-medium text-gray-800">{sku.name}</div>
                        <div className="text-xs text-gray-500">{sku.qty.toLocaleString()} sold</div>
                      </div>
                      <div className="font-semibold text-gray-800">{formatCurrency(sku.revenue)}</div>
                    </li>
                  ))}
                </ul>
              </div>
              <div>
                <h4 className="text-sm font-semibold text-gray-800 mb-3">
                  <MetricLabel sectionId="slowest-skus" className="text-sm font-semibold text-gray-800">
                    Slowest SKUs
                  </MetricLabel>
                </h4>
                {health.bottomSkus.length === 0 ? (
                  <p className="text-sm text-gray-500">Not enough SKUs to rank a bottom list.</p>
                ) : (
                  <ul className="space-y-2">
                    {health.bottomSkus.map((sku) => (
                      <li key={sku.beverageId} className="flex justify-between gap-4 border-b border-gray-100 pb-2">
                        <div>
                          <div className="font-medium text-gray-800">{sku.name}</div>
                          <div className="text-xs text-gray-500">{sku.qty.toLocaleString()} sold</div>
                        </div>
                        <div className="font-semibold text-gray-800">{formatCurrency(sku.revenue)}</div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )
        )}
      </div>
    </div>
  );
};

type SalesRow = Record<string, string | number>;

function figureMetrics(
  points: Array<{ label: string; amount: number }>,
  formatCurrency: (value: number) => string,
  tone: ReportMetric['tone'],
  keepOrder = false,
): ReportMetric[] {
  const ranked = points.filter((point) => point.amount !== 0);
  const shown = ranked.length <= 8
    ? ranked
    : keepOrder
      ? ranked.slice(-8)
      : [...ranked].sort((left, right) => Math.abs(right.amount) - Math.abs(left.amount)).slice(0, 8);
  return shown.map((point) => ({
    label: point.label,
    value: formatCurrency(point.amount),
    amount: point.amount,
    tone,
  }));
}

function salesChartExport(input: {
  tab: (typeof CHART_TABS)[number];
  showGrossProfit: boolean;
  formatCurrency: (value: number) => string;
  bars: Array<{ bar?: { name?: string } | null; totalQtySold: number; totalRevenue: number; totalCogs?: number; totalWasteQty?: number; totalCompQty?: number }>;
  users: Array<{ user?: { name?: string } | null; totalQtySold: number; totalRevenue: number; totalCogs?: number }>;
  beverages: Array<{ beverage?: { name?: string; size?: string; category?: string } | null; totalQtySold: number; totalRevenue: number; totalCogs?: number; totalWasteQty?: number; totalCompQty?: number }>;
  trend: Array<{ periodKey: string; totalQtySold: number; totalRevenue: number; totalCogs?: number }>;
  yoy: { thisYear: number | string; lastYear: number | string; monthly: Array<{ label: string; currentRevenue: number; previousRevenue: number }> } | null;
  topSkus: Array<{ name: string; qty: number; revenue: number }>;
  bottomSkus: Array<{ name: string; qty: number; revenue: number }>;
}): { title: string; filename: string; columns: ExportColumn<SalesRow>[]; rows: SalesRow[]; metrics: ReportMetric[] } {
  const money = input.formatCurrency;
  if (input.tab === 'Top Performers') {
    return {
      title: 'Top performers',
      filename: 'top-performers',
      columns: [
        { label: 'Waiter', value: (row) => row.waiter },
        { label: 'Quantity', value: (row) => row.quantity },
        { label: 'Revenue', value: (row) => row.revenue },
        ...(input.showGrossProfit ? [{ label: 'Cost', value: (row: SalesRow) => row.cost }] : []),
      ],
      rows: input.users.map((row) => ({
        waiter: row.user?.name || 'Unknown',
        quantity: row.totalQtySold,
        revenue: money(row.totalRevenue),
        cost: money(row.totalCogs ?? 0),
      })),
      metrics: figureMetrics(
        input.users.map((row) => ({ label: row.user?.name || 'Unknown', amount: row.totalRevenue })),
        money,
        'blue',
      ),
    };
  }
  if (input.tab === 'Revenue Trend') {
    if (input.yoy) {
      return {
        title: 'Revenue trend',
        filename: 'revenue-trend',
        columns: [
          { label: 'Month', value: (row) => row.month },
          { label: String(input.yoy.thisYear), value: (row) => row.current },
          { label: String(input.yoy.lastYear), value: (row) => row.previous },
        ],
        rows: input.yoy.monthly.map((row) => ({
          month: row.label,
          current: money(row.currentRevenue),
          previous: money(row.previousRevenue),
        })),
        metrics: figureMetrics(
          input.yoy.monthly.map((row) => ({ label: row.label, amount: row.currentRevenue })),
          money,
          'green',
          true,
        ),
      };
    }
    return {
      title: 'Revenue trend',
      filename: 'revenue-trend',
      columns: [
        { label: 'Period', value: (row) => row.period },
        { label: 'Quantity', value: (row) => row.quantity },
        { label: 'Revenue', value: (row) => row.revenue },
        ...(input.showGrossProfit ? [{ label: 'Cost', value: (row: SalesRow) => row.cost }] : []),
      ],
      rows: input.trend.map((row) => ({
        period: row.periodKey,
        quantity: row.totalQtySold,
        revenue: money(row.totalRevenue),
        cost: money(row.totalCogs ?? 0),
      })),
      metrics: figureMetrics(
        input.trend.map((row) => ({ label: row.periodKey, amount: row.totalRevenue })),
        money,
        'green',
        true,
      ),
    };
  }
  if (input.tab === 'Sales by Category') {
    const totals = new Map<string, number>();
    for (const row of input.beverages) {
      const category = row.beverage?.category || 'Uncategorized';
      totals.set(category, (totals.get(category) ?? 0) + row.totalRevenue);
    }
    return {
      title: 'Sales by category',
      filename: 'sales-by-category',
      columns: [
        { label: 'Category', value: (row) => row.category },
        { label: 'Revenue', value: (row) => row.revenue },
      ],
      rows: [...totals.entries()]
        .sort((a, b) => b[1] - a[1])
        .map(([category, revenue]) => ({ category, revenue: money(revenue) })),
      metrics: figureMetrics(
        [...totals.entries()].map(([category, revenue]) => ({ label: category, amount: revenue })),
        money,
        'teal',
      ),
    };
  }
  if (input.tab === 'Beverage Sales') {
    return {
      title: 'Beverage sales',
      filename: 'beverage-sales',
      columns: [
        { label: 'Beverage', value: (row) => row.beverage },
        { label: 'Size', value: (row) => row.size },
        { label: 'Category', value: (row) => row.category },
        { label: 'Quantity', value: (row) => row.quantity },
        { label: 'Revenue', value: (row) => row.revenue },
        ...(input.showGrossProfit ? [{ label: 'Cost', value: (row: SalesRow) => row.cost }] : []),
      ],
      rows: input.beverages.map((row) => ({
        beverage: row.beverage?.name || 'Unknown',
        size: row.beverage?.size || '',
        category: row.beverage?.category || '',
        quantity: row.totalQtySold,
        revenue: money(row.totalRevenue),
        cost: money(row.totalCogs ?? 0),
      })),
      metrics: figureMetrics(
        input.beverages.map((row) => ({ label: row.beverage?.name || 'Unknown', amount: row.totalRevenue })),
        money,
        'blue',
      ),
    };
  }
  if (input.tab === 'SKU Performance') {
    return {
      title: 'SKU performance',
      filename: 'sku-performance',
      columns: [
        { label: 'Section', value: (row) => row.list },
        { label: 'SKU', value: (row) => row.sku },
        { label: 'Quantity', value: (row) => row.quantity },
        { label: 'Revenue', value: (row) => row.revenue },
      ],
      rows: [
        ...input.topSkus.map((row) => ({ list: 'Top', sku: row.name, quantity: row.qty, revenue: money(row.revenue) })),
        ...input.bottomSkus.map((row) => ({ list: 'Slowest', sku: row.name, quantity: row.qty, revenue: money(row.revenue) })),
      ],
      metrics: figureMetrics(
        input.topSkus.map((row) => ({ label: row.name, amount: row.revenue })),
        money,
        'green',
      ),
    };
  }
  return {
    title: 'Bar performance',
    filename: 'bar-performance',
    columns: [
      { label: 'Bar', value: (row) => row.bar },
      { label: 'Quantity', value: (row) => row.quantity },
      { label: 'Revenue', value: (row) => row.revenue },
      ...(input.showGrossProfit ? [{ label: 'Cost', value: (row: SalesRow) => row.cost }] : []),
      { label: 'Waste', value: (row) => row.waste },
      { label: 'Comps', value: (row) => row.comps },
    ],
    rows: input.bars.map((row) => ({
      bar: row.bar?.name || 'Unknown bar',
      quantity: row.totalQtySold,
      revenue: money(row.totalRevenue),
      cost: money(row.totalCogs ?? 0),
      waste: row.totalWasteQty ?? 0,
      comps: row.totalCompQty ?? 0,
    })),
    metrics: figureMetrics(
      input.bars.map((row) => ({ label: row.bar?.name || 'Unknown bar', amount: row.totalRevenue })),
      money,
      'blue',
    ),
  };
}

export default SalesSummaryCharts;
