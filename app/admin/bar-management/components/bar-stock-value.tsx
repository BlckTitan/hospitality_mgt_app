'use client';

import { useState } from 'react';
import { useQuery } from 'convex/react';
import { api } from '../../../../convex/_generated/api';
import { Id } from '../../../../convex/_generated/dataModel';
import { Button } from '../../../../shared/button';
import { GuideTopic } from '../../../../shared/pageGuide';
import Spinner from '../../../../shared/spinner';
import { formatPropertyMoney } from '../../inventory-management/components/money';
import { BAR_HUB_GUIDE_ID } from './barManagementPageGuide';

export default function BarStockValue({
  currentPropertyId,
  currency,
}: {
  currentPropertyId: Id<'properties'>;
  currency?: string;
}) {
  const [pickedDate, setPickedDate] = useState('');
  const [barId, setBarId] = useState('');
  const summary = useQuery(api.userStockLogs.getBarStockValueSummary, {
    propertyId: currentPropertyId,
    ...(pickedDate ? { logDate: pickedDate } : {}),
    ...(barId ? { barId: barId as Id<'bars'> } : {}),
  });
  if (summary === undefined) {
    return (
      <div className="w-full flex justify-center items-center py-8">
        <Spinner size="sm" />
      </div>
    );
  }

  const money = (value: number) => formatPropertyMoney(value, currency);
  const bars = summary.availableBars;
  const viewingToday = summary.dateKey === summary.today;

  return (
    <section className="mb-8">
      <div className="mb-3 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-base font-semibold text-gray-800">
            Bar stock value · {summary.dateKey}
          </h2>
          <p className="text-xs text-gray-500 mt-1">
            {viewingToday
              ? 'Live stock at each bar, priced like User Stock Logs. After the day is closed, opening and stock at hand match that day’s User Stock Logs.'
              : 'Stock at each bar on this date, priced like User Stock Logs. After the day is closed, opening and stock at hand match that day’s User Stock Logs.'}
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <label className="w-44 text-sm font-medium text-gray-700">
            Bar
            <select
              className="mt-1 block w-full px-3 py-2 border border-gray-300 rounded-md"
              value={barId}
              onChange={(event) => setBarId(event.target.value)}
            >
              <option value="">All bars</option>
              {bars.map((bar) => (
                <option key={bar.barId} value={bar.barId}>
                  {bar.barName}
                </option>
              ))}
            </select>
          </label>
          <label className="w-44 text-sm font-medium text-gray-700" htmlFor="bar-stock-value-date">
            Date
            <input
              id="bar-stock-value-date"
              type="date"
              className="mt-1 block w-full px-3 py-2 border border-gray-300 rounded-md"
              value={pickedDate || summary.dateKey}
              max={summary.today}
              onChange={(event) => {
                const next = event.target.value;
                if (!next || next >= summary.today) {
                  setPickedDate('');
                  return;
                }
                setPickedDate(next);
              }}
            />
          </label>
          {pickedDate && (
            <Button type="button" variant="outline-dark" onClick={() => setPickedDate('')}>
              Today
            </Button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <ValueCard
          sectionId="opening-value"
          label="Opening stock value"
          value={money(summary.openingValue)}
        />
        <ValueCard
          sectionId="sales-value"
          label="Total sales value"
          value={money(summary.salesValue)}
          tone="green"
        />
        <ValueCard
          sectionId="stock-at-hand"
          label="Stock at hand"
          value={money(summary.stockAtHandValue)}
          tone="blue"
        />
      </div>
      <p className="text-xs text-gray-500 mt-2">
        Opening and stock at hand are bar stock only, at each drink&apos;s selling price. Until a count is saved, stock at hand is bottles still at the bar after issues, waste, comps, and POS pours. After the day is closed, it is the closing bottles, the same figures as User Stock Logs.
        {summary.includesStoreStock
          ? ' Store bottles are listed separately and are not included in these bar totals.'
          : ''}
      </p>

      {!barId && (summary.bars.length > 1 || summary.includesStoreStock) && (
        <div className="mt-3 overflow-x-auto">
          <table className="min-w-full border bg-white">
            <thead className="bg-gray-50">
              <tr>
                <th className="p-2 text-left text-sm font-medium text-gray-600">Bar</th>
                <th className="p-2 text-right text-sm font-medium text-gray-600">Opening stock value</th>
                <th className="p-2 text-right text-sm font-medium text-gray-600">Total sales value</th>
                <th className="p-2 text-right text-sm font-medium text-gray-600">Stock at hand</th>
              </tr>
            </thead>
            <tbody>
              {summary.bars.map((bar) => (
                <tr key={bar.barId} className="border-t">
                  <td className="p-2 text-sm text-gray-800">{bar.barName}</td>
                  <td className="p-2 text-sm text-right text-gray-800">{money(bar.openingValue)}</td>
                  <td className="p-2 text-sm text-right text-gray-800">{money(bar.salesValue)}</td>
                  <td className="p-2 text-sm text-right font-medium text-gray-900">{money(bar.stockAtHandValue)}</td>
                </tr>
              ))}
              {summary.includesStoreStock && (
                <tr className="border-t">
                  <td className="p-2 text-sm text-gray-800">Store</td>
                  <td className="p-2 text-sm text-right text-gray-800">{money(summary.storeOpeningValue)}</td>
                  <td className="p-2 text-sm text-right text-gray-800">—</td>
                  <td className="p-2 text-sm text-right font-medium text-gray-900">{money(summary.storeStockAtHandValue)}</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function ValueCard({
  sectionId,
  label,
  value,
  tone,
}: {
  sectionId: string;
  label: string;
  value: string;
  tone?: 'green' | 'blue';
}) {
  const tones = {
    green: 'bg-emerald-50 border-emerald-200',
    blue: 'bg-blue-50 border-blue-200',
    default: 'bg-gray-50 border-gray-200',
  };
  const labelTones = {
    green: 'text-emerald-700',
    blue: 'text-blue-700',
    default: 'text-gray-600',
  };
  const valueTones = {
    green: 'text-emerald-900',
    blue: 'text-blue-900',
    default: 'text-gray-900',
  };
  const key = tone ?? 'default';

  return (
    <div className={`border rounded-lg p-3 ${tones[key]}`}>
      <GuideTopic guideId={BAR_HUB_GUIDE_ID} sectionId={sectionId} className={`text-xs font-medium ${labelTones[key]}`}>
        {label}
      </GuideTopic>
      <div className={`text-lg font-bold ${valueTones[key]}`}>{value}</div>
    </div>
  );
}
