'use client'
import { goToList } from '../../../../../shared/goToList';

import { FcDocument, FcEmptyTrash } from "react-icons/fc";
import { MdEditDocument } from "react-icons/md";
import { Button } from '../../../../../shared/button';
import { Suspense, useMemo, useState } from "react";
import { useConvexAuth, useQuery } from "convex/react";
import { useGuardedMutation as useMutation } from '../../../../../shared/submitLock';
import { toast } from "sonner";
import { useDebounce } from "use-debounce";
import { api } from "../../../../../convex/_generated/api";
import { Id } from "../../../../../convex/_generated/dataModel";
import { rowMatchesSearch } from "../../../../../convex/lib/rowSearch";
import { TableColumn } from "../../../../../shared/table";
import PaginationComponent, { TableSearch } from "../../../../../shared/pagination";
import { formatPropertyMoney, propertyCurrencyCode, usePropertyCurrency } from "../../../inventory-management/components/money";
import { usePermissions } from "../../../../../hooks/usePermissions";
import { isWaiterView } from "../../../../../lib/staff-scope";
import { GuideTopic } from "../../../../../shared/pageGuide";
import { RecordMissedDay } from "./recordMissedDay";

interface UserStockLogProps {
  _id: string;
  propertyId: string;
  shiftId: string;
  userId: string;
  barId: string;
  beverageId: string;
  logDate: string;
  openingStock: number;
  newStockReceived: number;
  totalStock: number;
  closingStock: number;
  salesQuantity: number;
  salesValue: number;
  wasteQuantity?: number;
  compQuantity?: number;
  unitCostAtSale?: number;
  cogsValue?: number;
  isFinalized: boolean;
  correctionOpen?: boolean;
  lastUpdatedAt: number;
  shift?: {
    _id: string;
    userId: string;
    barId: string;
    shiftDate: string;
    startTime: string;
    endTime?: string;
    isFinalized: boolean;
  };
  beverage?: {
    _id: string;
    name: string;
    category: string;
    unitOfMeasure: string;
    unitPrice: number;
    isActive: boolean;
  };
  user?: {
    _id: string;
    name: string;
    email: string;
  };
  dutyUsers?: Array<{
    name: string;
    userId?: string;
  }>;
  bar?: {
    _id: string;
    name: string;
    location: string;
    barType: string;
    isActive: boolean;
  };
}

function dutyLabel(row: UserStockLogProps, userId?: string) {
  const people = row.dutyUsers ?? [];
  if (userId) {
    const selected = people.find((person) => person.userId === userId);
    if (selected?.name) return selected.name;
  }
  const names = people.map((person) => person.name).filter(Boolean);
  if (names.length > 0) return names.join(', ');
  if (!row.barId) return row.user?.name || 'N/A';
  return 'No one on duty';
}

function groupLogsByBar(rows: UserStockLogProps[], userId?: string) {
  const groups = new Map<string, UserStockLogProps[]>();
  for (const row of rows) {
    const key = row.barId || 'unassigned';
    const list = groups.get(key) ?? [];
    list.push(row);
    groups.set(key, list);
  }
  return [...groups.entries()]
    .map(([key, logs]) => ({
      key,
      barName: logs[0]?.bar?.name || 'N/A',
      duty: dutyLabel(logs[0], userId),
      logs,
    }))
    .sort((a, b) => a.barName.localeCompare(b.barName, undefined, { sensitivity: 'base' }));
}

const FINALIZE_BATCH = 15;

const UserStockLogs = ({ 
  currentPropertyId, 
  currency: propertyCurrency,
  filters,
  todayKey,
}: { 
  currentPropertyId: Id<"properties">;
  currency?: string;
  filters?: any;
  todayKey?: string;
}) => {
  const { isAuthenticated } = useConvexAuth();
  const { roles, isLoading: rolesLoading, hasGranularPermission } = usePermissions();
  const showGrossProfit = !rolesLoading && !isWaiterView(roles);
  const canReopenStock = !rolesLoading && hasGranularPermission('fnb.stock.reopen');
  const queriedCurrency = usePropertyCurrency(currentPropertyId);
  const currency = propertyCurrencyCode(propertyCurrency || queriedCurrency);
  const [finalizingAll, setFinalizingAll] = useState(false);
  const [reopening, setReopening] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedQuery] = useDebounce(searchQuery, 300);
  const canQuery = isAuthenticated && Boolean(currentPropertyId);
  const logDate = typeof filters?.logDate === 'string' && filters.logDate ? filters.logDate : undefined;

  const barDailyLogs = useQuery(
    api.userStockLogs.getBarDailyStockLogs,
    canQuery && filters?.barId && logDate
      ? { barId: filters.barId as Id<'bars'>, logDate }
      : 'skip',
  );
  const propertyDailyLogs = useQuery(
    api.userStockLogs.getPropertyDailyStockLogs,
    canQuery && logDate && !filters?.barId
      ? { propertyId: currentPropertyId, logDate }
      : 'skip',
  );
  const stockLogData = filters?.barId ? barDailyLogs : propertyDailyLogs;
  
  const removeUserStockLog = useMutation(api.userStockLogs.deleteUserStockLog);
  const finalizeUserStockLog = useMutation(api.userStockLogs.finalizeUserStockLog);
  const finalizeUserStockLogs = useMutation(api.userStockLogs.finalizeUserStockLogs);
  const reopenBarDay = useMutation(api.userStockLogs.reopenBarDayForCorrection);

  const handleDelete = async (id: string, beverageName: string) => {
    if (!confirm('Are you sure you want to delete stock log for: ' + beverageName + '?')) return;
    try {
      const response = await removeUserStockLog({ stockLogId: id as Id<'userStockLogs'> });

      if (response.success === true) {
        toast.success(response.message);
        // Reload page after deletion
        goToList("/admin/bar-management/user-stock-logs");
      } else {
        return toast.error(response.message);
      }
    } catch (error) {
      console.log(`Failed to delete user stock log! ${error}`);
      toast.error("Failed to delete user stock log. Please try again.");
    }
  };

  const handleFinalize = async (id: string, beverageName: string) => {
    if (!confirm('Finalize this stock log for: ' + beverageName + '? An administrator can reopen it later from this page.')) return;
    try {
      const response = await finalizeUserStockLog({ stockLogId: id as Id<'userStockLogs'> });

      if (response.success === true) {
        toast.success(response.message);
        // Reload page after finalization
        goToList("/admin/bar-management/user-stock-logs");
      } else {
        return toast.error(response.message);
      }
    } catch (error) {
      console.log(`Failed to finalize user stock log! ${error}`);
      toast.error("Failed to finalize user stock log. Please try again.");
    }
  };

  const visibleLogs = () => {
    if (!stockLogData || stockLogData.success !== true) return [];
    const loaded = stockLogData.data ?? [];
    if (!filters?.userId) return loaded;
    return loaded.filter((row) =>
      row.userId === filters.userId ||
      (row.dutyUsers ?? []).some((person) => person.userId === filters.userId),
    );
  };

  const selectedBarLogs = () => {
    if (!filters?.barId || !stockLogData || stockLogData.success !== true) return [];
    return stockLogData.data ?? [];
  };

  const handleReopen = async () => {
    if (!filters?.barId || !logDate) {
      toast.error('Select a bar and a date first');
      return;
    }
    const dayLogs = selectedBarLogs();
    const barName = dayLogs[0]?.bar?.name || 'this bar';
    const count = dayLogs.filter((row) => row.isFinalized).length;
    if (count === 0) {
      toast.error('This day is not finalized');
      return;
    }
    const noun = count === 1 ? 'finalized drink' : 'finalized drinks';
    if (!confirm(
      `Reopen ${barName} on ${logDate}? ${count} ${noun} will be editable on this page. Staff cannot change them from My stock. Finalize the day again when the correction is done.`,
    )) return;

    setReopening(true);
    try {
      const response = await reopenBarDay({
        barId: filters.barId as Id<'bars'>,
        logDate,
      });
      if (response.success === true) {
        toast.success(response.message);
      } else {
        toast.error(response.message);
      }
    } catch (error) {
      console.log(`Failed to reopen stock for correction! ${error}`);
      toast.error('Failed to reopen this stock. Please try again.');
    } finally {
      setReopening(false);
    }
  };

  const handleFinalizeAll = async () => {
    const openLogs = visibleLogs().filter((row) => !row.isFinalized);
    if (openLogs.length === 0) {
      toast.error('No open stock logs to finalize');
      return;
    }
    const noun = openLogs.length === 1 ? 'stock log' : 'stock logs';
    const dateLabel = filters?.logDate ? ` for ${filters.logDate}` : '';
    if (!confirm(`Finalize ${openLogs.length} open ${noun}${dateLabel}?`)) return;

    setFinalizingAll(true);
    let finalized = 0;
    try {
      for (let index = 0; index < openLogs.length; index += FINALIZE_BATCH) {
        const stockLogIds = openLogs
          .slice(index, index + FINALIZE_BATCH)
          .map((row) => row._id as Id<'userStockLogs'>);
        const response = await finalizeUserStockLogs({ stockLogIds });
        if (response.success !== true) {
          toast.error(
            finalized > 0
              ? `${response.message} ${finalized} already finalized.`
              : response.message,
          );
          return;
        }
        finalized += response.finalized ?? 0;
      }
      toast.success(finalized === 1 ? '1 stock log finalized' : `${finalized} stock logs finalized`);
    } catch (error) {
      console.log(`Failed to finalize user stock logs! ${error}`);
      toast.error(
        finalized > 0
          ? `Failed to finalize the remaining stock logs. ${finalized} already finalized.`
          : 'Failed to finalize user stock logs. Please try again.',
      );
    } finally {
      setFinalizingAll(false);
    }
  };

  const formatDate = (timestamp: number) => {
    return new Date(timestamp).toLocaleString();
  };

  const formatCurrency = (amount: number) => formatPropertyMoney(amount, currency);

  const getStockLogStatusBadge = (row: UserStockLogProps) => {
    const correcting = row.correctionOpen === true && !row.isFinalized;
    const label = correcting ? 'Correction' : row.isFinalized ? 'Finalized' : 'Active';
    const tone = correcting ? 'bg-amber-600' : row.isFinalized ? 'bg-green-600' : 'bg-yellow-600';
    return (
      <p className={`w-fit h-fit px-2 py-1 text-white rounded-sm ${tone}`}>
        {label}
      </p>
    );
  };

  const tableColumns: TableColumn<UserStockLogProps>[] = [
    {
      label: 'Action',
      key: '_id',
      pin: 'left',
      render: (value, row) => (
        <div className='flex justify-evenly lg:justify-start items-center gap-1'>
          {row.isFinalized ? (
            <span className="inline-flex cursor-not-allowed" title="Cannot edit - record is finalized">
              <button
                type="button"
                disabled
                aria-label="Cannot edit - record is finalized"
                className="pointer-events-none mr-2 border-0 bg-transparent p-0 text-amber-400 opacity-50"
              >
                <i className="icon">
                  <MdEditDocument />
                </i>
              </button>
            </span>
          ) : (
            <a
              href={`/admin/bar-management/user-stock-logs/edit?stock_log_id=${row._id}`}
              className="!mr-2 !no-underline !text-amber-400"
              title={row.correctionOpen ? 'Correct this stock log' : 'Edit stock log'}
            >
              <i className="icon">
                <MdEditDocument />
              </i>
            </a>
          )}

          {!row.isFinalized && (
            <Button
              variant='success'
              size='sm'
              onClick={() => handleFinalize(row._id, row.beverage?.name || 'Unknown')}
              title='Finalize stock log'
              className='!text-white'
              disabled={finalizingAll}
            >
              <i className='icon'>
                <FcDocument />
              </i>
            </Button>
          )}

          <Button
            variant='white'
            onClick={() => handleDelete(row._id, row.beverage?.name || 'Unknown')}
            title={row.isFinalized ? 'Cannot delete - record is finalized' : 'Delete stock log'}
            disabled={row.isFinalized}
          >
            <i className={`icon ${row.isFinalized ? 'opacity-50 cursor-not-allowed' : ''}`}>
              <FcEmptyTrash />
            </i>
          </Button>
        </div>
      ),
    },
    {
      label: 'Beverage',
      key: 'beverage',
      render: (value, row) => (
        <span>{row.beverage?.name || 'N/A'}</span>
      )
    },
    {
      label: 'Opening Stock',
      key: 'openingStock',
      render: (value, row) => (
        <span>{row.openingStock} {row.beverage?.unitOfMeasure || 'units'}</span>
      )
    },
    {
      label: 'New Stock',
      key: 'newStockReceived',
      render: (value, row) => (
        <span className="text-blue-600">{row.newStockReceived} {row.beverage?.unitOfMeasure || 'units'}</span>
      )
    },
    {
      label: 'Total Stock',
      key: 'totalStock',
      render: (value, row) => (
        <span className="font-semibold">{row.totalStock} {row.beverage?.unitOfMeasure || 'units'}</span>
      )
    },
    {
      label: 'Closing Stock',
      key: 'closingStock',
      render: (value, row) => (
        <span>{row.closingStock} {row.beverage?.unitOfMeasure || 'units'}</span>
      )
    },
    {
      label: 'Waste',
      key: 'wasteQuantity',
      render: (value, row) => (
        <span>{row.wasteQuantity ?? 0} {row.beverage?.unitOfMeasure || 'units'}</span>
      )
    },
    {
      label: 'Comps',
      key: 'compQuantity',
      render: (value, row) => (
        <span>{row.compQuantity ?? 0} {row.beverage?.unitOfMeasure || 'units'}</span>
      )
    },
    {
      label: 'Sales Quantity',
      key: 'salesQuantity',
      render: (value, row) => (
        <span className={row.salesQuantity > 0 ? 'text-green-600 font-semibold' : 'text-gray-600'}>
          {row.salesQuantity} {row.beverage?.unitOfMeasure || 'units'}
        </span>
      )
    },
    {
      label: 'Sales Value',
      key: 'salesValue',
      render: (value, row) => (
        <span className={row.salesValue > 0 ? 'text-green-600 font-semibold' : 'text-gray-600'}>
          {formatCurrency(row.salesValue)}
        </span>
      )
    },
    {
      label: 'COGS',
      key: 'cogsValue',
      render: (value, row) => (
        <span className="text-gray-700">
          {formatCurrency(row.cogsValue ?? 0)}
        </span>
      )
    },
    ...(showGrossProfit
      ? [{
          label: 'Gross Profit',
          key: 'unitCostAtSale' as const,
          render: (_value: number | undefined, row: UserStockLogProps) => {
            const profit = row.salesValue - (row.cogsValue ?? 0);
            return (
              <span className={profit > 0 ? 'text-green-600 font-semibold' : profit < 0 ? 'text-red-600 font-semibold' : 'text-gray-600'}>
                {formatCurrency(profit)}
              </span>
            );
          },
        }]
      : []),
    {
      label: 'Status',
      key: 'isFinalized',
      render: (value, row) => (
        <span>{getStockLogStatusBadge(row)}</span>
      )
    },
    {
      label: 'Last Updated',
      key: 'lastUpdatedAt',
      render: (value, row) => (
        <span>{formatDate(row.lastUpdatedAt)}</span>
      )
    },
  ];

  if (stockLogData === undefined) {
    return <p className="p-4">Loading</p>;
  }

  const rows = visibleLogs();
  const openCount = rows.filter((row) => !row.isFinalized).length;
  const barDayLogs = selectedBarLogs();
  const finalizedCount = barDayLogs.filter((row) => row.isFinalized).length;
  const correctionCount = barDayLogs.filter((row) => row.correctionOpen === true && !row.isFinalized).length;
  const recordingMissedDay = Boolean(
    canReopenStock &&
      filters?.barId &&
      logDate &&
      todayKey &&
      logDate < todayKey &&
      finalizedCount === 0 &&
      correctionCount === 0,
  );
  const searchTerm = typeof debouncedQuery === 'string' ? debouncedQuery.trim() : '';
  const searchedRows = searchTerm.length >= 2
    ? rows.filter((row) => rowMatchesSearch(row, searchTerm))
    : rows;
  const groups = groupLogsByBar(searchedRows, filters?.userId);
  const filterKey = `${logDate ?? ''}:${filters?.barId ?? ''}:${filters?.userId ?? ''}`;

  return (
    <div className="w-full h-full min-w-0">
      <DailyStockValueSummary
        logs={rows}
        currency={currency}
        logDate={logDate}
      />
      {canReopenStock && !filters?.barId && (
        <p className="mb-3 rounded-md border border-gray-200 bg-gray-50 px-3 py-2 text-sm text-gray-700">
          Choose one bar and a date, then Apply Filters. Reopen for correction appears when that day is finalized. A past date with no finalized sheet can be recorded from paper.
        </p>
      )}
      {recordingMissedDay && filters?.barId && logDate && (
        <RecordMissedDay
          propertyId={currentPropertyId}
          barId={filters.barId as Id<'bars'>}
          logDate={logDate}
          existingBeverageIds={barDayLogs.map((row) => row.beverageId)}
        />
      )}
      {canReopenStock && filters?.barId && finalizedCount === 0 && correctionCount === 0 && !recordingMissedDay && (
        <p className="mb-3 rounded-md border border-gray-200 bg-gray-50 px-3 py-2 text-sm text-gray-700">
          This bar has no finalized stock on this date.
        </p>
      )}
      {canReopenStock && filters?.barId && correctionCount > 0 && (
        <p className="mb-3 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          This day is open for an administrator correction. Update the drinks, then finalize the stock.
          Staff cannot change it from My stock.
        </p>
      )}
      <TableSearch
        value={searchQuery}
        placeholder="Search by beverage"
        setSearchQuery={setSearchQuery}
        leading={
          (canReopenStock && filters?.barId && finalizedCount > 0) || openCount > 0 ? (
            <div className="flex flex-wrap items-center gap-2">
              {canReopenStock && filters?.barId && finalizedCount > 0 && (
                <Button
                  variant="outline-dark"
                  onClick={handleReopen}
                  disabled={reopening || finalizingAll}
                >
                  {reopening ? 'Reopening…' : `Reopen for correction (${finalizedCount})`}
                </Button>
              )}
              {openCount > 0 ? (
                <Button
                  variant="success"
                  onClick={handleFinalizeAll}
                  disabled={finalizingAll || reopening}
                >
                  {finalizingAll ? 'Finalizing…' : `Finalize all (${openCount})`}
                </Button>
              ) : null}
            </div>
          ) : null
        }
      />
      {groups.length === 0 ? (
        <div className="w-full h-full flex justify-center items-center py-8">
          {searchTerm.length >= 2
            ? 'No matching results were found.'
            : filters?.userId && barDayLogs.length > 0
              ? 'This date has a sheet, and the user filter is hiding it. Clear the user filter to see those drinks.'
              : 'No data available!'}
        </div>
      ) : (
        groups.map((group) => (
          <section key={group.key} className="mb-6">
            <div className="mb-2 flex flex-wrap items-baseline gap-x-6 gap-y-1">
              <p className="text-sm text-gray-800">
                <span className="font-medium text-gray-500">Bar</span>{' '}
                <span className="font-semibold">{group.barName}</span>
              </p>
              <p className="text-sm text-gray-800">
                <span className="font-medium text-gray-500">On duty</span>{' '}
                <span className="font-semibold">{group.duty}</span>
              </p>
            </div>
            <Suspense>
              <PaginationComponent
                key={`${filterKey}:${group.key}`}
                collectionName="userStockLogs"
                columns={tableColumns}
                jointTableData={group.logs}
                filterKey={`${filterKey}:${group.key}`}
                showSearch={false}
                showIndex={false}
              />
            </Suspense>
          </section>
        ))
      )}
    </div>
  );
};

function DailyStockValueSummary({
  logs,
  currency,
  logDate,
}: {
  logs: UserStockLogProps[];
  currency?: string;
  logDate?: string;
}) {
  const summary = useMemo(() => {
    let openingValue = 0;
    let salesValue = 0;
    let stockLeftValue = 0;

    for (const log of logs) {
      const unitPrice = log.beverage?.unitPrice ?? 0;
      openingValue += (log.openingStock ?? 0) * unitPrice;
      salesValue += log.salesValue ?? 0;
      stockLeftValue += (log.closingStock ?? 0) * unitPrice;
    }

    return { openingValue, salesValue, stockLeftValue };
  }, [logs]);

  const money = (value: number) => formatPropertyMoney(value, currency);

  return (
    <section className="mb-4">
      <h2 className="text-base font-semibold text-gray-800 mb-2">
        Daily stock value{logDate ? ` · ${logDate}` : ''}
      </h2>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <ValueCard sectionId="opening-value" label="Opening stock value" value={money(summary.openingValue)} />
        <ValueCard sectionId="sales-value" label="Total sales value" value={money(summary.salesValue)} tone="green" />
        <ValueCard sectionId="stock-left" label="Stock left value" value={money(summary.stockLeftValue)} tone="blue" />
      </div>
      <p className="text-xs text-gray-500 mt-2">
        Opening and stock left use each drink&apos;s selling price. After the day is closed, these match Bar Management for the same bar and date. Sales is the amount recorded on this day&apos;s logs.
      </p>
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
      <GuideTopic guideId="bar-user-stock-logs" sectionId={sectionId} className={`text-xs font-medium ${labelTones[key]}`}>
        {label}
      </GuideTopic>
      <div className={`text-lg font-bold ${valueTones[key]}`}>{value}</div>
    </div>
  );
}

export default UserStockLogs;
