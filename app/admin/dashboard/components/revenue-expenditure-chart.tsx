'use client';

import { useMemo } from 'react';
import { useQuery } from 'convex/react';
import {
  CategoryScale,
  Chart as ChartJS,
  Legend,
  LinearScale,
  LineElement,
  PointElement,
  Tooltip,
  type TooltipItem,
} from 'chart.js';
import { Line } from 'react-chartjs-2';
import { api } from '../../../../convex/_generated/api';
import { Id } from '../../../../convex/_generated/dataModel';
import {
  cashPeriodBounds,
  shiftCashPeriodAnchor,
  type CashPeriodKind,
} from '../../../../lib/cashPeriod';
import { formatPropertyMoney, propertyCurrencyCode } from '../../inventory-management/components/money';
import { GuideTopic } from '../../../../shared/pageGuide';
import { DASHBOARD_GUIDE_ID } from './dashboardPageGuide';

ChartJS.register(CategoryScale, LinearScale, LineElement, PointElement, Tooltip, Legend);

const REVENUE_COLOR = 'rgb(22, 163, 74)';
const EXPENDITURE_COLOR = 'rgb(220, 38, 38)';

function compactAxisMoney(value: number, currency?: string) {
  const code = propertyCurrencyCode(currency);
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency: code,
      notation: 'compact',
      maximumFractionDigits: 1,
    }).format(value);
  } catch {
    return formatPropertyMoney(value, currency);
  }
}

function pointLabel(key: string, grain: 'day' | 'month'): string {
  if (grain === 'month') {
    const [year, month] = key.split('-').map(Number);
    return new Date(Date.UTC(year, (month || 1) - 1, 1)).toLocaleDateString(undefined, {
      month: 'short',
      year: 'numeric',
      timeZone: 'UTC',
    });
  }
  const [year, month, day] = key.split('-').map(Number);
  return new Date(Date.UTC(year, (month || 1) - 1, day || 1)).toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });
}

function trendWindow(
  kind: CashPeriodKind,
  anchor: number,
  timeZone: string,
  periodStart: number,
  periodEnd: number,
): { start: number; end: number; grain: 'day' | 'month' } {
  if (kind === 'year') {
    return { start: periodStart, end: periodEnd, grain: 'month' };
  }
  if (kind === 'day') {
    const earlier = shiftCashPeriodAnchor(anchor, 'day', timeZone, -13);
    return {
      start: cashPeriodBounds(earlier, 'day', timeZone).start,
      end: periodEnd,
      grain: 'day',
    };
  }
  return { start: periodStart, end: periodEnd, grain: 'day' };
}

export function RevenueExpenditureChart({
  propertyId,
  currency,
  timeZone,
  kind,
  anchor,
  periodStart,
  periodEnd,
}: {
  propertyId: Id<'properties'>;
  currency?: string;
  timeZone: string;
  kind: CashPeriodKind;
  anchor: number;
  periodStart: number;
  periodEnd: number;
}) {
  const window = useMemo(
    () => trendWindow(kind, anchor, timeZone, periodStart, periodEnd),
    [anchor, kind, periodEnd, periodStart, timeZone],
  );
  const result = useQuery(api.dashboard.getRevenueExpenditureTrend, {
    propertyId,
    start: window.start,
    end: window.end,
    grain: window.grain,
  });

  const money = (value: number) => formatPropertyMoney(value, currency);
  const points = result?.data.points ?? [];
  const grain = result?.data.grain ?? window.grain;
  const totals = points.reduce(
    (sum, point) => ({
      revenue: sum.revenue + point.revenue,
      expenditure: sum.expenditure + point.expenditure,
    }),
    { revenue: 0, expenditure: 0 },
  );
  const net = totals.revenue - totals.expenditure;

  const chartData = useMemo(
    () => ({
      labels: points.map((point) => pointLabel(point.key, grain)),
      datasets: [
        {
          label: 'Revenue',
          data: points.map((point) => point.revenue),
          borderColor: REVENUE_COLOR,
          backgroundColor: 'rgba(22, 163, 74, 0.15)',
          pointBackgroundColor: REVENUE_COLOR,
          tension: 0.25,
          borderWidth: 2,
          pointRadius: 3,
        },
        {
          label: 'Expenditure',
          data: points.map((point) => point.expenditure),
          borderColor: EXPENDITURE_COLOR,
          backgroundColor: 'rgba(220, 38, 38, 0.12)',
          pointBackgroundColor: EXPENDITURE_COLOR,
          borderDash: [6, 4],
          tension: 0.25,
          borderWidth: 2,
          pointRadius: 3,
        },
      ],
    }),
    [grain, points],
  );

  const options = useMemo(
    () => ({
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: 'index' as const, intersect: false },
      plugins: {
        legend: { position: 'bottom' as const },
        tooltip: {
          callbacks: {
            label: (item: TooltipItem<'line'>) =>
              `${item.dataset.label}: ${formatPropertyMoney(item.parsed.y ?? 0, currency)}`,
          },
        },
      },
      scales: {
        x: {
          ticks: { maxRotation: 0, autoSkip: true, maxTicksLimit: 6 },
        },
        y: {
          beginAtZero: true,
          ticks: {
            callback: (value: string | number) => compactAxisMoney(Number(value), currency),
          },
        },
      },
    }),
    [currency],
  );

  const subtitle =
    kind === 'day'
      ? 'Each day for the 14 days through the selected day.'
      : kind === 'year'
        ? 'Each month of the selected year.'
        : 'Each day of the selected period.';

  return (
    <div className="flex h-full min-w-0 flex-col border p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2 mb-1">
        <h4 className="font-semibold">
          <GuideTopic guideId={DASHBOARD_GUIDE_ID} sectionId="trend" className="font-semibold text-gray-900">
            Revenue and expenditure
          </GuideTopic>
        </h4>
        {result?.data && (
          <p className={`text-sm ${net < 0 ? 'text-red-600' : 'text-slate-700'}`}>
            {kind === 'day' ? '14-day net' : 'Period net'} {money(net)}
          </p>
        )}
      </div>
      <p className="text-sm text-slate-600 mb-3">{subtitle}</p>
      {result === undefined ? (
        <p className="text-sm text-slate-600">Loading trend…</p>
      ) : points.length === 0 ? (
        <p className="text-sm text-slate-600">No days in this period.</p>
      ) : (
        <div className="h-64 min-w-0 w-full">
          <Line data={chartData} options={options} />
        </div>
      )}
    </div>
  );
}
