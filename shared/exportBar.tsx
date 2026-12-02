'use client';

import { useState } from 'react';
import { useQuery } from 'convex/react';
import { toast } from 'sonner';
import { api } from '../convex/_generated/api';
import { cn } from '../lib/utils';
import {
  downloadExcel,
  downloadPdf,
  exportFilename,
  printDocument,
  textFromNode,
  type ExportColumn,
  type ExportDocument,
  type ReportMetric,
} from '../lib/tableExport';
import type { TableColumn } from './table';

export function usePropertyLabel(propertyId?: string) {
  const listed = useQuery(api.property.listAccessibleProperties, propertyId ? {} : 'skip');
  return listed?.data?.find((property) => property._id === propertyId)?.name ?? '';
}

export function ReportMasthead({
  propertyName,
  title,
  period,
  context,
}: {
  propertyName?: string;
  title: string;
  period: string;
  context?: string;
}) {
  return (
    <header className="mb-4 overflow-hidden rounded-md bg-[#0f2744] px-4 py-3 text-white">
      <p className="text-[11px] uppercase tracking-[0.08em] text-slate-300">{propertyName || 'Property report'}</p>
      <h2 className="mt-1 text-lg font-semibold">{title}</h2>
      <p className="mt-1 text-sm text-slate-100">Period: {period}</p>
      {context ? <p className="mt-1 text-xs text-slate-300">{context}</p> : null}
    </header>
  );
}

const ACTIONS = ['PDF', 'Excel', 'Print'] as const;
type ExportAction = (typeof ACTIONS)[number];

export function exportColumnsFromTable<T>(columns: TableColumn<T>[]): ExportColumn<T>[] {
  return columns.filter(isExportColumn).map((column) => ({
    label: column.label,
    value: (row) => columnPlain(column, row),
  }));
}

function isExportColumn<T>(column: TableColumn<T>) {
  if (column.exportValue === false) return false;
  const label = column.label.trim();
  if (!label) return false;
  if (/^actions?$/i.test(label)) return false;
  if (/^(photo|image|avatar)$/i.test(label)) return false;
  return true;
}

function columnPlain<T>(column: TableColumn<T>, row: T) {
  if (typeof column.exportValue === 'function') {
    const value = column.exportValue(row[column.key], row);
    return value == null ? '' : value;
  }
  if (column.render) {
    try {
      return textFromNode(column.render(row[column.key], row)).replace(/\s+/g, ' ').trim();
    } catch {
      return '';
    }
  }
  const raw = row[column.key];
  if (raw == null) return '';
  if (typeof raw === 'string' || typeof raw === 'number' || typeof raw === 'boolean') return String(raw);
  return '';
}

export function ExportBar<T>({
  title,
  filename,
  columns,
  rows,
  resolveRows,
  subtitle,
  propertyId,
  propertyName,
  period,
  context,
  metrics,
  disabled = false,
  className,
}: {
  title: string;
  filename?: string;
  columns: ExportColumn<T>[];
  rows?: T[];
  resolveRows?: () =>
    | T[]
    | { rows: T[]; truncated?: boolean }
    | Promise<T[] | { rows: T[]; truncated?: boolean }>;
  subtitle?: string;
  propertyId?: string;
  propertyName?: string;
  period?: string;
  context?: string;
  metrics?: ReportMetric[];
  disabled?: boolean;
  className?: string;
}) {
  const [busy, setBusy] = useState<ExportAction | null>(null);
  const lookedUpProperty = usePropertyLabel(propertyName ? undefined : propertyId);
  const idleDisabled = disabled || columns.length === 0 || (rows !== undefined && rows.length === 0 && !resolveRows);

  const run = async (action: ExportAction) => {
    if (busy) return;
    setBusy(action);
    try {
      const resolved = resolveRows ? await resolveRows() : (rows ?? []);
      const exportRows = Array.isArray(resolved) ? resolved : resolved.rows;
      const truncated = Array.isArray(resolved) ? false : Boolean(resolved.truncated);
      if (exportRows.length === 0) {
        toast.error('Nothing to export.');
        return;
      }
      const document: ExportDocument<T> = {
        title,
        filename: filename ?? exportFilename(title),
        columns,
        rows: exportRows,
        subtitle,
        propertyName: propertyName || lookedUpProperty || undefined,
        period,
        context,
        metrics,
      };
      if (action === 'PDF') await downloadPdf(document);
      else if (action === 'Excel') await downloadExcel(document);
      else printDocument(document);
      if (truncated) toast.message('Export includes the first 5,000 matching rows.');
    } catch (error) {
      console.error(error);
      toast.error(action === 'Print' ? 'Could not open the print view.' : `Could not download the ${action} file.`);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div
      className={cn('inline-flex overflow-hidden rounded-md border border-neutral-300 bg-white text-sm', className)}
      role="group"
      aria-label={`Export ${title}`}
    >
      {ACTIONS.map((action, index) => (
        <button
          key={action}
          type="button"
          disabled={idleDisabled || busy !== null}
          aria-busy={busy === action}
          onClick={() => void run(action)}
          className={cn(
            'px-3 py-1.5 font-medium text-neutral-800 hover:bg-neutral-100 disabled:cursor-not-allowed disabled:opacity-50',
            index > 0 && 'border-l border-neutral-300',
          )}
        >
          {busy === action ? '…' : action}
        </button>
      ))}
    </div>
  );
}
