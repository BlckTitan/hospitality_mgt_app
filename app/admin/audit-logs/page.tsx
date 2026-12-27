'use client';

import { FormEvent, useState } from 'react';
import { usePaginatedQuery, useQuery } from 'convex/react';
import { GuardedForm, useGuardedMutation as useMutation } from '../../../shared/submitLock';
import { api } from '../../../convex/_generated/api';
import { BackLink } from '../../../shared/pageHeader';
import { usePermissions } from '../../../hooks/usePermissions';

const CATEGORIES = [
  { value: '', label: 'All modules' },
  { value: 'user_admin', label: 'Users and roles' },
  { value: 'finance', label: 'Finance and refunds' },
  { value: 'inventory', label: 'Inventory' },
  { value: 'reservation', label: 'Reservations' },
  { value: 'payroll', label: 'Payroll' },
  { value: 'settings', label: 'Settings' },
] as const;

type Category = (typeof CATEGORIES)[number]['value'];
type Scope = 'property' | 'organization';

const CATEGORY_LABEL: Record<Exclude<Category, ''>, string> = {
  user_admin: 'Users and roles',
  finance: 'Finance',
  inventory: 'Inventory',
  reservation: 'Reservations',
  payroll: 'Payroll',
  settings: 'Settings',
};

function formatWhen(timestamp: number) {
  return new Date(timestamp).toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function changeText(changes: unknown) {
  if (!changes) return '';
  try {
    return JSON.stringify(changes, null, 2);
  } catch {
    return '';
  }
}

export default function AuditLogsPage() {
  const propertiesResponse = useQuery(api.property.getAllProperties);
  const currentProperty = propertiesResponse?.data?.[0];
  const propertyId = currentProperty?._id;
  const { hasGranularPermission } = usePermissions();
  const canRefund =
    hasGranularPermission('finance.refund') || hasGranularPermission('financial.refund');

  const [scope, setScope] = useState<Scope>('property');
  const [category, setCategory] = useState<Category>('');
  const [refundOpen, setRefundOpen] = useState(false);
  const [amount, setAmount] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'card' | 'bank_transfer' | 'other'>('cash');
  const [reason, setReason] = useState('');
  const [referenceLabel, setReferenceLabel] = useState('');
  const [refundMessage, setRefundMessage] = useState('');
  const [refunding, setRefunding] = useState(false);
  const recordRefund = useMutation(api.refunds.recordRefund);

  const logs = usePaginatedQuery(
    api.auditLogs.list,
    scope === 'organization'
      ? { scope, ...(category ? { category } : {}) }
      : propertyId
        ? { scope, propertyId, ...(category ? { category } : {}) }
        : 'skip',
    { initialNumItems: 25 },
  );

  async function onRefund(event: FormEvent) {
    event.preventDefault();
    if (!propertyId) return;
    setRefunding(true);
    setRefundMessage('');
    try {
      const result = await recordRefund({
        propertyId,
        amount: Number(amount),
        paymentMethod,
        reason,
        referenceLabel,
      });
      setRefundMessage(result.message);
      if (result.success) {
        setAmount('');
        setReason('');
        setReferenceLabel('');
        setRefundOpen(false);
        setScope('property');
        setCategory('finance');
      }
    } catch (error) {
      setRefundMessage(error instanceof Error ? error.message : 'Could not record the refund');
    } finally {
      setRefunding(false);
    }
  }

  if (!propertiesResponse) {
    return <div className="flex h-full w-full items-center justify-center">Loading...</div>;
  }
  if (!propertyId) {
    return (
      <div className="flex h-full w-full items-center justify-center">
        <p className="text-xl">No properties yet!</p>
      </div>
    );
  }

  return (
    <div className="w-full bg-white p-4">
      <header className="mb-4 flex items-start justify-between gap-3 border-b pb-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold text-gray-800">Audit trail</h1>
          <p className="mt-1 max-w-2xl text-sm text-neutral-600">
            Who changed users, money, stock, reservations, payroll, and settings.
            Role permission changes are listed under Users and roles for the property where the administrator made the change.
          </p>
        </div>
        <BackLink />
      </header>

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <label className="text-sm text-neutral-700">
          Scope
          <select
            className="ml-2 rounded border border-neutral-300 px-2 py-1.5 text-sm"
            value={scope}
            onChange={(event) => setScope(event.target.value as Scope)}
          >
            <option value="property">{currentProperty.name}</option>
            <option value="organization">Organization</option>
          </select>
        </label>
        <label className="text-sm text-neutral-700">
          Module
          <select
            className="ml-2 rounded border border-neutral-300 px-2 py-1.5 text-sm"
            value={category}
            onChange={(event) => setCategory(event.target.value as Category)}
          >
            {CATEGORIES.map((item) => (
              <option key={item.value || 'all'} value={item.value}>{item.label}</option>
            ))}
          </select>
        </label>
        {canRefund && (
          <button
            type="button"
            className="rounded border border-neutral-300 px-3 py-1.5 text-sm font-medium text-neutral-800"
            onClick={() => setRefundOpen((open) => !open)}
          >
            {refundOpen ? 'Close refund' : 'Record refund'}
          </button>
        )}
      </div>

      {refundOpen && canRefund && (
        <GuardedForm onSubmit={onRefund} className="mb-4 grid max-w-3xl gap-3 rounded border border-neutral-200 p-3 sm:grid-cols-2">
          <label className="text-sm text-neutral-700">
            Amount ({currentProperty.currency || 'USD'})
            <input
              required
              inputMode="decimal"
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
              className="mt-1 w-full rounded border border-neutral-300 px-2 py-1.5"
            />
          </label>
          <label className="text-sm text-neutral-700">
            Method
            <select
              value={paymentMethod}
              onChange={(event) => setPaymentMethod(event.target.value as typeof paymentMethod)}
              className="mt-1 w-full rounded border border-neutral-300 px-2 py-1.5"
            >
              <option value="cash">Cash</option>
              <option value="card">Card</option>
              <option value="bank_transfer">Bank transfer</option>
              <option value="other">Other</option>
            </select>
          </label>
          <label className="text-sm text-neutral-700">
            Reference
            <input
              required
              value={referenceLabel}
              onChange={(event) => setReferenceLabel(event.target.value)}
              placeholder="Confirmation or check number"
              className="mt-1 w-full rounded border border-neutral-300 px-2 py-1.5"
            />
          </label>
          <label className="text-sm text-neutral-700">
            Reason
            <input
              required
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              className="mt-1 w-full rounded border border-neutral-300 px-2 py-1.5"
            />
          </label>
          <div className="sm:col-span-2">
            <button
              type="submit"
              disabled={refunding}
              className="rounded bg-neutral-900 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-60"
            >
              {refunding ? 'Saving...' : 'Save refund'}
            </button>
          </div>
        </GuardedForm>
      )}
      {refundMessage && <p className="mb-3 text-sm text-neutral-700">{refundMessage}</p>}

      <div className="w-full overflow-x-auto">
        <table className="mb-0 w-full min-w-full border-collapse border border-neutral-200 text-left text-sm">
          <thead className="bg-neutral-50">
            <tr>
              {['SN', 'When', 'Who', 'Module', 'What happened'].map((label) => (
                <th key={label} className="whitespace-nowrap border border-neutral-200 px-3 py-2 font-semibold">
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {logs.results.map((row, index) => {
              const detail = changeText(row.changes);
              return (
                <tr key={row._id} className="align-top odd:bg-white even:bg-neutral-50">
                  <td className="whitespace-nowrap border border-neutral-200 px-3 py-2">{index + 1}</td>
                  <td className="whitespace-nowrap border border-neutral-200 px-3 py-2">{formatWhen(row.timestamp)}</td>
                  <td className="whitespace-nowrap border border-neutral-200 px-3 py-2">{row.actorName}</td>
                  <td className="whitespace-nowrap border border-neutral-200 px-3 py-2">{CATEGORY_LABEL[row.category]}</td>
                  <td className="border border-neutral-200 px-3 py-2">
                    <div>{row.summary}</div>
                    <div className="mt-1 text-xs text-neutral-500">{row.action}</div>
                    {detail && (
                      <details className="mt-1">
                        <summary className="cursor-pointer text-xs text-blue-700">Before and after</summary>
                        <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap text-xs text-neutral-700">{detail}</pre>
                      </details>
                    )}
                  </td>
                </tr>
              );
            })}
            {logs.results.length === 0 && logs.status !== 'LoadingFirstPage' && (
              <tr>
                <td colSpan={5} className="border border-neutral-200 px-3 py-6 text-center text-neutral-600">
                  No audit events in this view yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {logs.status === 'LoadingFirstPage' && <p className="mt-3 text-sm text-neutral-600">Loading...</p>}
      {logs.status === 'CanLoadMore' && (
        <button
          type="button"
          className="mt-3 rounded border border-neutral-300 px-3 py-1.5 text-sm"
          onClick={() => logs.loadMore(25)}
        >
          Load more
        </button>
      )}
    </div>
  );
}
