'use client'
import { goToList } from '../../../../../shared/goToList';

import { BackLink } from '../../../../../shared/pageHeader';
import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { useQuery } from 'convex/react';
import { useGuardedMutation as useMutation } from '../../../../../shared/submitLock';
import { Button } from '../../../../../shared/button';
import Spinner from '../../../../../shared/spinner';
import { toast } from 'sonner';
import { api } from '../../../../../convex/_generated/api';
import { Id } from '../../../../../convex/_generated/dataModel';
import { PayrollPageGuide } from '../../components/payrollPageGuide';
import { formatPayrollMoney, PayrollStatus } from '../../components/payrollFormat';
import { ExportBar } from '../../../../../shared/exportBar';

function formatDate(ms?: number) {
  if (!ms) return '—';
  return new Date(ms).toISOString().slice(0, 10);
}

function PayrollViewInner() {
  const searchParams = useSearchParams();
  const payrollId = searchParams.get('payroll_id') as Id<'payrolls'> | null;
  const payroll = useQuery(
    api.payrolls.getPayroll,
    payrollId ? { payrollId: payrollId } : 'skip'
  );
  const preparePay = useMutation(api.payrolls.preparePay);
  const approvePayroll = useMutation(api.payrolls.approvePayroll);
  const downloadPaymentFiles = useMutation(api.payrolls.downloadPaymentFiles);
  const markAsPaid = useMutation(api.payrolls.markAsPaid);

  if (!payrollId) return <p className="p-4">Missing payroll id.</p>;
  if (payroll === undefined) {
    return <div className="p-4"><Spinner size="sm" /></div>;
  }
  if (!payroll.success || !payroll.data) {
    return <p className="p-4">{payroll.message ?? 'Payroll not found'}</p>;
  }

  const run = payroll.data;
  const money = (amount?: number | null) => formatPayrollMoney(amount, run.country);

  const runAction = async (
    action: () => Promise<{ success: boolean; message?: string }>,
    successHref?: string
  ) => {
    const response = await action();
    if (response.success === false) {
      toast.error(response.message);
      return;
    }
    toast.success(response.message ?? 'Done');
    if (successHref) goToList(successHref);
  };

  const totals = [
    { label: 'Gross', value: money(run.totalGrossPay), hint: 'Earnings paid to staff' },
    { label: 'Deductions', value: money(run.totalDeductions), hint: 'Tax, pension, shortages' },
    { label: 'Employer cost', value: money(run.totalEmployerCost), hint: 'Not taken from net pay' },
    { label: 'Net', value: money(run.totalNetPay), hint: 'Amount to pay out' },
  ];

  return (
    <div className="w-full p-4 bg-white">
      <header className="w-full border-b mb-4 pb-3 flex justify-between items-start gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-bold text-gray-800">
              Payroll {formatDate(run.payPeriodStart)} – {formatDate(run.payPeriodEnd)}
            </h1>
            <PayrollStatus status={run.status} label={run.statusLabel} />
          </div>
          <PayrollPageGuide page="payroll-view" />
          <p className="text-sm text-slate-600 mt-1">
            Pay date {formatDate(run.payDate)}
            {run.schedule ? ` · ${run.schedule.name}` : ''}
          </p>
        </div>
        <BackLink />
      </header>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
        {totals.map((card) => (
          <div key={card.label} className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-3">
            <p className="text-xs uppercase tracking-wide text-slate-500">{card.label}</p>
            <p className="text-lg font-semibold text-slate-900">{card.value}</p>
            <p className="text-xs text-slate-500">{card.hint}</p>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap gap-2 mb-4">
        {(run.status === 'draft' || run.status === 'calculated') && (
          <Button variant="dark" onClick={() => runAction(() => preparePay({ payrollId: run._id }))}>
            {run.status === 'calculated' ? 'Recalculate' : 'Prepare pay'}
          </Button>
        )}
        {run.status === 'calculated' && (
          <Button variant="dark" onClick={() => runAction(() => approvePayroll({ payrollId: run._id }))}>
            Approve payroll
          </Button>
        )}
        {(run.status === 'approved' || run.status === 'processed') && (
          <Button
            variant="dark"
            onClick={() =>
              runAction(
                () => downloadPaymentFiles({ payrollId: run._id }),
                `/admin/payroll-management/payroll/export?payroll_id=${run._id}`
              )
            }
          >
            Download payment files
          </Button>
        )}
        {(run.status === 'processed' || run.status === 'approved') && (
          <Button variant="dark" onClick={() => runAction(() => markAsPaid({ payrollId: run._id }))}>
            Mark as paid
          </Button>
        )}
      </div>
      <p className="text-sm text-slate-600 mb-4">
        Prepare pay includes only people on this pay cycle. Salary uses every calendar day, including weekends.
        Nigeria PAYE uses the 2026 bands after employee pension and rent relief. The person who approves cannot mark the run as paid.
      </p>

      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h4 className="mb-0">Staff pay</h4>
        <ExportBar<(typeof run.staffPay)[number]>
          title={`Payroll ${formatDate(run.payPeriodStart)} to ${formatDate(run.payPeriodEnd)}`}
          filename="payroll"
          subtitle={run.statusLabel}
          rows={run.staffPay}
          columns={[
            { label: 'Staff', value: (line) => line.staffName },
            { label: 'Regular hours', value: (line) => line.regularHours },
            { label: 'Overtime hours', value: (line) => line.overtimeHours },
            { label: 'Gross', value: (line) => line.grossPay },
            { label: 'Deductions', value: (line) => line.totalDeductions },
            { label: 'Employer cost', value: (line) => line.employerCost ?? 0 },
            { label: 'Net', value: (line) => line.netPay },
            {
              label: 'Pay items',
              value: (line) => line.items.map((item) => `${item.label}: ${item.amount}`).join('; '),
            },
          ]}
        />
      </div>
      <div className="overflow-x-auto rounded-lg border border-slate-200">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-left text-slate-600">
            <tr>
              <th className="p-3 font-medium">Staff</th>
              <th className="p-3 font-medium">Hours</th>
              <th className="p-3 font-medium text-right">Gross</th>
              <th className="p-3 font-medium text-right">Deductions</th>
              <th className="p-3 font-medium text-right">Net</th>
              <th className="p-3 font-medium">Pay items</th>
              <th className="p-3"></th>
            </tr>
          </thead>
          <tbody>
            {run.staffPay.length === 0 && (
              <tr>
                <td className="p-3 text-slate-500" colSpan={7}>
                  No staff pay yet. Prepare pay after hours and time off are approved.
                </td>
              </tr>
            )}
            {run.staffPay.map((line) => {
              const earnings = line.items.filter((item) => item.kind !== 'deduction' && item.kind !== 'employer');
              const deductions = line.items.filter((item) => item.kind === 'deduction');
              const employer = line.items.filter((item) => item.kind === 'employer');
              return (
                <tr key={line._id} className="border-t border-slate-100 align-top">
                  <td className="p-3">
                    <div className="font-medium text-slate-900">{line.staffName}</div>
                    <div className="text-xs text-slate-500 capitalize">{line.paymentMethod?.replace('_', ' ')}</div>
                  </td>
                  <td className="p-3 whitespace-nowrap">{line.regularHours} + OT {line.overtimeHours}</td>
                  <td className="p-3 text-right whitespace-nowrap">{money(line.grossPay)}</td>
                  <td className="p-3 text-right whitespace-nowrap">{money(line.totalDeductions)}</td>
                  <td className="p-3 text-right whitespace-nowrap font-medium">{money(line.netPay)}</td>
                  <td className="p-3">
                    {earnings.map((item) => (
                      <div key={item._id}>{item.label}: {money(item.amount)}</div>
                    ))}
                    {deductions.map((item) => (
                      <div key={item._id} className="text-rose-700">{item.label}: −{money(item.amount)}</div>
                    ))}
                    {employer.map((item) => (
                      <div key={item._id} className="text-slate-500">{item.label}: {money(item.amount)} employer</div>
                    ))}
                  </td>
                  <td className="p-3">
                    {line.payslipId && (
                      <a className="text-sky-700 hover:underline" href={`/admin/payroll-management/payroll/payslip?payslip_id=${line.payslipId}`}>
                        Payslip
                      </a>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export default function PayrollViewPage() {
  return (
    <Suspense fallback={<div className="p-4">Loading...</div>}>
      <PayrollViewInner />
    </Suspense>
  );
}
