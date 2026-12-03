'use client';

import { useMemo } from 'react';
import { ArcElement, Chart as ChartJS, Legend, Tooltip, type TooltipItem } from 'chart.js';
import { Pie } from 'react-chartjs-2';
import { formatPropertyMoney } from '../../inventory-management/components/money';
import {
  EXPENSE_CATEGORY_OPTIONS,
  expenseCategoryColor,
} from '../../expenses/components/categoryLabels';
import { GuideTopic } from '../../../../shared/pageGuide';
import { DASHBOARD_GUIDE_ID } from './dashboardPageGuide';

ChartJS.register(ArcElement, Legend, Tooltip);

type Slice = {
  key: string;
  label: string;
  amount: number;
  fill: string;
  stroke: string;
};

const REVENUE_SOURCES: { key: string; label: string; fill: string; stroke: string }[] = [
  { key: 'rooms', label: 'Rooms', fill: 'rgba(30, 64, 175, 0.85)', stroke: 'rgb(30, 64, 175)' },
  { key: 'short', label: 'Short stays', fill: 'rgba(13, 148, 136, 0.85)', stroke: 'rgb(13, 148, 136)' },
  { key: 'beverages', label: 'Beverages', fill: 'rgba(124, 58, 237, 0.85)', stroke: 'rgb(124, 58, 237)' },
  { key: 'restaurant', label: 'Restaurant', fill: 'rgba(22, 101, 52, 0.85)', stroke: 'rgb(22, 101, 52)' },
];

function shareLabel(amount: number, total: number) {
  if (!total) return '0%';
  return `${Math.round((amount / total) * 100)}%`;
}

function MixPie({
  title,
  sectionId,
  caption,
  slices,
  currency,
  emptyMessage,
}: {
  title: string;
  sectionId: string;
  caption: string;
  slices: Slice[];
  currency?: string;
  emptyMessage: string;
}) {
  const visible = useMemo(
    () =>
      slices
        .filter((slice) => slice.amount > 0)
        .sort((a, b) => b.amount - a.amount || a.label.localeCompare(b.label)),
    [slices],
  );
  const total = visible.reduce((sum, slice) => sum + slice.amount, 0);
  const top = visible[0];

  const chartData = useMemo(
    () => ({
      labels: visible.map((slice) => slice.label),
      datasets: [
        {
          data: visible.map((slice) => slice.amount),
          backgroundColor: visible.map((slice) => slice.fill),
          borderColor: visible.map((slice) => slice.stroke),
          borderWidth: 1,
        },
      ],
    }),
    [visible],
  );

  const options = useMemo(
    () => ({
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: {
          position: 'bottom' as const,
          labels: { boxWidth: 12, font: { size: 11 } },
        },
        tooltip: {
          callbacks: {
            label: (item: TooltipItem<'pie'>) => {
              const amount = Number(item.raw) || 0;
              return `${item.label}: ${formatPropertyMoney(amount, currency)} (${shareLabel(amount, total)})`;
            },
          },
        },
      },
    }),
    [currency, total],
  );

  return (
    <div className="flex h-full min-w-0 flex-col border p-4">
      <div className="mb-1 flex flex-wrap items-baseline justify-between gap-2">
        <h4 className="font-semibold">
          <GuideTopic guideId={DASHBOARD_GUIDE_ID} sectionId={sectionId} className="font-semibold text-gray-900">
            {title}
          </GuideTopic>
        </h4>
        {top && (
          <p className="text-sm text-slate-700">
            Highest: {top.label} · {shareLabel(top.amount, total)}
          </p>
        )}
      </div>
      <p className="mb-3 text-sm text-slate-600">{caption}</p>
      {visible.length === 0 ? (
        <p className="text-sm text-slate-600">{emptyMessage}</p>
      ) : (
        <div className="h-64 min-w-0 w-full">
          <Pie data={chartData} options={options} />
        </div>
      )}
    </div>
  );
}

export function RevenueMixChart({
  currency,
  roomRevenue,
  shortStayRevenue,
  fnbRevenue,
  restaurantRevenue,
}: {
  currency?: string;
  roomRevenue: number;
  shortStayRevenue: number;
  fnbRevenue: number;
  restaurantRevenue: number;
}) {
  const slices = useMemo<Slice[]>(
    () =>
      [
        { ...REVENUE_SOURCES[0], amount: roomRevenue },
        { ...REVENUE_SOURCES[1], amount: shortStayRevenue },
        { ...REVENUE_SOURCES[2], amount: fnbRevenue },
        { ...REVENUE_SOURCES[3], amount: restaurantRevenue },
      ],
    [fnbRevenue, restaurantRevenue, roomRevenue, shortStayRevenue],
  );

  return (
    <MixPie
      title="Revenue sources"
      sectionId="revenue-mix"
      caption="Share of rooms, short stays, beverages, and the restaurant for the selected period."
      slices={slices}
      currency={currency}
      emptyMessage="No revenue in this period."
    />
  );
}

export function ExpenditureMixChart({
  currency,
  expenses,
  customExpenses,
}: {
  currency?: string;
  expenses: {
    utilities: number;
    supplies: number;
    staff: number;
    maintenance: number;
    other: number;
  };
  customExpenses: { name: string; amount: number }[];
}) {
  const slices = useMemo<Slice[]>(() => {
    const system = EXPENSE_CATEGORY_OPTIONS.map((item) => {
      const color = expenseCategoryColor(item.value);
      return {
        key: item.value,
        label: item.label,
        amount: expenses[item.value] ?? 0,
        fill: color.fill,
        stroke: color.stroke,
      };
    });
    const custom = customExpenses.map((item, index) => {
      const color = expenseCategoryColor(item.name, index);
      return {
        key: item.name,
        label: item.name,
        amount: item.amount,
        fill: color.fill,
        stroke: color.stroke,
      };
    });
    return [...system, ...custom];
  }, [customExpenses, expenses]);

  return (
    <MixPie
      title="Expenditure"
      sectionId="expenditure-mix"
      caption="Share of the expense ledger by category for the selected period."
      slices={slices}
      currency={currency}
      emptyMessage="No expenditure in this period."
    />
  );
}
