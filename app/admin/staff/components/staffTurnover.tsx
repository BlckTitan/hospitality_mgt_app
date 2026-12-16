'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useQuery, useConvexAuth } from 'convex/react';
import { api } from '../../../../convex/_generated/api';
import { Id } from '../../../../convex/_generated/dataModel';
import { Button } from '../../../../shared/button';
import { GuideTopic } from '../../../../shared/pageGuide';
import {
  cashPeriodBounds,
  cashPeriodLabel,
  shiftCashPeriodAnchor,
  type CashPeriodKind,
} from '../../../../lib/cashPeriod';
import { DASHBOARD_GUIDE_ID } from '../../dashboard/components/dashboardPageGuide';

const PERIODS: CashPeriodKind[] = ['month', 'year'];

function formatRate(value: number | null) {
  if (value === null) return '—';
  return `${value.toFixed(1)}%`;
}

function formatTenure(months: number | null) {
  if (months === null) return '—';
  if (months >= 12) return `${(months / 12).toFixed(1)} yr`;
  if (months < 1) return 'Under a month';
  return `${Math.round(months)} mo`;
}

function formatLeftOn(iso: string) {
  const [year, month, day] = iso.split('-').map(Number);
  if (!year || !month || !day) return iso;
  return new Date(Date.UTC(year, month - 1, day)).toLocaleDateString(undefined, {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

function Tile({
  label,
  value,
  topic,
}: {
  label: string;
  value: string | number;
  topic?: boolean;
}) {
  return (
    <div className="w-full border p-3">
      {topic ? (
        <GuideTopic guideId={DASHBOARD_GUIDE_ID} sectionId="turnover" className="text-sm text-slate-600">
          {label}
        </GuideTopic>
      ) : (
        <p className="text-sm text-slate-600">{label}</p>
      )}
      <p className="text-2xl font-semibold">{value}</p>
    </div>
  );
}

export function StaffTurnoverPanel({
  variant,
  propertyId,
  timeZone,
}: {
  variant: 'dashboard' | 'strip';
  propertyId?: Id<'properties'>;
  timeZone?: string;
}) {
  const { isAuthenticated, isLoading } = useConvexAuth();
  const [now] = useState(() => Date.now());
  const [kind, setKind] = useState<CashPeriodKind>('year');
  const [anchor, setAnchor] = useState(() => Date.now());
  const zone = timeZone?.trim() || 'UTC';
  const range = useMemo(() => cashPeriodBounds(anchor, kind, zone), [anchor, kind, zone]);
  const label = useMemo(() => cashPeriodLabel(anchor, kind, zone), [anchor, kind, zone]);

  const report = useQuery(
    api.staff.getStaffTurnover,
    !isAuthenticated || !propertyId
      ? 'skip'
      : variant === 'dashboard'
        ? { propertyId, now, start: range.start, end: range.end }
        : { propertyId, now },
  );

  if (!propertyId) return null;
  if (isLoading || (isAuthenticated && report === undefined)) {
    return <section className="border p-4 mb-4">Loading turnover…</section>;
  }
  if (!report) return null;
  if (!report.success) {
    return <section className="border p-4 mb-4 text-sm text-slate-600">{report.message}</section>;
  }

  const data = report.data;
  const caption = `People who left, as a share of the ${data.worked} ${data.worked === 1 ? 'person' : 'people'} employed at any point in this period. Headcount is who is employed now, including people on leave.`;

  const tiles = (
    <div className={`grid grid-cols-2 gap-3 ${variant === 'dashboard' ? 'lg:grid-cols-3' : 'lg:grid-cols-4'}`}>
      <Tile label="Headcount" value={data.headcount} />
      {variant === 'dashboard' ? <Tile label="On leave" value={data.onLeave} /> : null}
      <Tile label="Hired" value={data.hired} />
      <Tile label="Left" value={data.left} />
      <Tile label="Turnover" value={formatRate(data.turnoverRate)} topic={variant === 'dashboard'} />
      {variant === 'dashboard' ? <Tile label="Avg tenure" value={formatTenure(data.averageTenureMonths)} /> : null}
    </div>
  );

  if (variant === 'strip') {
    return (
      <section className="border p-4 mb-4">
        <p className="text-sm font-medium text-slate-700 mb-3">Turnover · {data.periodLabel}</p>
        {tiles}
        <p className="text-sm text-slate-600 mt-3">
          On leave {data.onLeave} · Average tenure {formatTenure(data.averageTenureMonths)}. {caption}
        </p>
      </section>
    );
  }

  return (
    <section className="border p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
        <div className="flex flex-wrap items-center gap-2">
          {PERIODS.map((periodKind) => (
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
          <Button size="sm" variant="outline-dark" onClick={() => setAnchor(shiftCashPeriodAnchor(anchor, kind, zone, -1))}>
            Previous
          </Button>
          <span className="px-2 font-medium">{label}</span>
          <Button size="sm" variant="outline-dark" onClick={() => setAnchor(shiftCashPeriodAnchor(anchor, kind, zone, 1))}>
            Next
          </Button>
          <Button
            size="sm"
            variant="outline-secondary"
            onClick={() => {
              setKind('year');
              setAnchor(Date.now());
            }}
          >
            This year
          </Button>
        </div>
        <Link href="/admin/staff" className="text-sm text-blue-600">
          Staff
        </Link>
      </div>
      {tiles}
      <p className="text-sm text-slate-600 mt-3">{caption}</p>

      <div className="mt-6">
        <p className="font-medium mb-2">By department</p>
        {data.departments.length === 0 ? (
          <p className="text-sm text-slate-600">No staff recorded for this property.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm border">
              <thead>
                <tr className="bg-slate-50 text-left">
                  <th className="p-2">Department</th>
                  <th className="p-2">Headcount</th>
                  <th className="p-2">Hired</th>
                  <th className="p-2">Left</th>
                  <th className="p-2">Turnover</th>
                </tr>
              </thead>
              <tbody>
                {data.departments.map((row) => (
                  <tr key={row.department} className="border-t">
                    <td className="p-2">{row.label}</td>
                    <td className="p-2">{row.headcount}</td>
                    <td className="p-2">{row.hired}</td>
                    <td className="p-2">{row.left}</td>
                    <td className="p-2">{formatRate(row.turnoverRate)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="mt-6">
        <p className="font-medium mb-2">People who left</p>
        {data.leavers.length === 0 ? (
          <p className="text-sm text-slate-600">Nobody left in this period.</p>
        ) : (
          <ul className="text-sm space-y-1">
            {data.leavers.map((row) => (
              <li key={row.staffId}>
                <Link href={`/admin/staff/view?staff_id=${row.staffId}`} className="text-blue-600">
                  {row.name}
                </Link>
                {' · '}
                {row.role}
                {' · '}
                {row.departmentLabel}
                {' · '}
                {formatLeftOn(row.leftOn)}
              </li>
            ))}
          </ul>
        )}
        {data.leaverCount > data.leavers.length ? (
          <p className="text-sm text-slate-600 mt-2">
            Showing {data.leavers.length} of {data.leaverCount}.
          </p>
        ) : null}
      </div>
    </section>
  );
}
