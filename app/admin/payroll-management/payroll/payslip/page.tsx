'use client'

import { BackLink } from '../../../../../shared/pageHeader';
import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { useQuery } from 'convex/react';
import Spinner from '../../../../../shared/spinner';
import { api } from '../../../../../convex/_generated/api';
import { Id } from '../../../../../convex/_generated/dataModel';
import { PayrollPageGuide } from '../../components/payrollPageGuide';
import { formatPayrollMoney } from '../../components/payrollFormat';

function formatDate(ms?: number) {
  if (!ms) return '—';
  return new Date(ms).toISOString().slice(0, 10);
}

function PayslipInner() {
  const searchParams = useSearchParams();
  const payslipId = searchParams.get('payslip_id') as Id<'payslips'> | null;
  const response = useQuery(
    api.payrolls.getPayslip,
    payslipId ? { payslipId } : 'skip'
  );

  if (!payslipId) return <p className="p-4">Missing payslip id.</p>;
  if (response === undefined) return <div className="p-4"><Spinner size="sm" /></div>;
  if (!response.success || !response.data) return <p className="p-4">{response.message}</p>;

  const { payslip, run, staff, country } = response.data;
  const snapshot = payslip.snapshot as {
    staffName?: string;
    periodStart?: number;
    periodEnd?: number;
    payDate?: number;
    grossPay?: number;
    totalDeductions?: number;
    netPay?: number;
    employerCost?: number;
    items?: Array<{ label: string; amount: number; kind?: string; code?: string }>;
  };
  const money = (amount?: number) => formatPayrollMoney(amount, country);
  const items = snapshot.items ?? [];
  const earnings = items.filter((item) => item.kind !== 'deduction' && item.kind !== 'employer');
  const deductions = items.filter((item) => item.kind === 'deduction');
  const employer = items.filter((item) => item.kind === 'employer');
  const name = snapshot.staffName ?? `${staff?.firstName ?? ''} ${staff?.lastName ?? ''}`.trim();

  return (
    <div className="w-full p-4 bg-slate-100 min-h-full">
      <header className="w-full mb-4 flex justify-between items-start gap-3">
        <div>
          <h1 className="text-2xl font-bold text-gray-800">Payslip</h1>
          <PayrollPageGuide page="payslip" />
        </div>
        <BackLink />
      </header>
      <article className="mx-auto max-w-2xl bg-white rounded-xl border border-slate-200 shadow-sm p-6">
        <div className="flex justify-between gap-4 border-b pb-4 mb-4">
          <div>
            <p className="text-xs uppercase tracking-wide text-slate-500">Staff</p>
            <h2 className="text-xl font-semibold text-slate-900">{name}</h2>
            <p className="text-sm text-slate-600">
              {staff?.employeeNumber ? `${staff.employeeNumber} · ` : ''}
              {staff?.department ?? ''}
            </p>
          </div>
          <div className="text-right text-sm text-slate-600">
            <p>{formatDate(snapshot.periodStart)} – {formatDate(snapshot.periodEnd)}</p>
            <p>Pay date {formatDate(snapshot.payDate)}</p>
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
          <section>
            <h3 className="text-sm font-semibold text-slate-700 mb-2">Earnings</h3>
            <ul className="space-y-1 text-sm">
              {earnings.map((item) => (
                <li key={`${item.code}-${item.label}`} className="flex justify-between gap-3">
                  <span>{item.label}</span>
                  <span>{money(item.amount)}</span>
                </li>
              ))}
              {earnings.length === 0 && <li className="text-slate-500">None</li>}
            </ul>
          </section>
          <section>
            <h3 className="text-sm font-semibold text-slate-700 mb-2">Deductions</h3>
            <ul className="space-y-1 text-sm">
              {deductions.map((item) => (
                <li key={`${item.code}-${item.label}`} className="flex justify-between gap-3 text-rose-700">
                  <span>{item.label}</span>
                  <span>−{money(item.amount)}</span>
                </li>
              ))}
              {deductions.length === 0 && <li className="text-slate-500">None</li>}
            </ul>
          </section>
        </div>
        {employer.length > 0 && (
          <section className="mt-4 text-sm text-slate-600">
            <h3 className="font-semibold text-slate-700 mb-1">Employer cost</h3>
            {employer.map((item) => (
              <p key={item.label} className="flex justify-between">
                <span>{item.label}</span>
                <span>{money(item.amount)}</span>
              </p>
            ))}
            <p className="text-xs mt-1">This is not deducted from net pay.</p>
          </section>
        )}
        <dl className="mt-6 grid grid-cols-3 gap-3 border-t pt-4">
          <div>
            <dt className="text-xs text-slate-500">Gross</dt>
            <dd className="font-medium">{money(snapshot.grossPay)}</dd>
          </div>
          <div>
            <dt className="text-xs text-slate-500">Deductions</dt>
            <dd className="font-medium">{money(snapshot.totalDeductions)}</dd>
          </div>
          <div>
            <dt className="text-xs text-slate-500">Net pay</dt>
            <dd className="text-lg font-semibold">{money(snapshot.netPay)}</dd>
          </div>
        </dl>
      </article>
      {run && (
        <p className="text-center mt-4">
          <a className="text-sky-700 hover:underline" href={`/admin/payroll-management/payroll/view?payroll_id=${run._id}`}>
            Back to Payroll
          </a>
        </p>
      )}
    </div>
  );
}

export default function PayslipPage() {
  return (
    <Suspense fallback={<div className="p-4">Loading...</div>}>
      <PayslipInner />
    </Suspense>
  );
}
