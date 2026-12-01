'use client'
import { goToList } from '../../../../../shared/goToList';

import { BackLink } from '../../../../../shared/pageHeader';
import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { useMutation, useQuery } from 'convex/react';
import { Button } from '../../../../../shared/button';
import Spinner from '../../../../../shared/spinner';
import { toast } from 'sonner';
import { api } from '../../../../../convex/_generated/api';
import { Id } from '../../../../../convex/_generated/dataModel';
import { PayrollPageGuide } from '../../components/payrollPageGuide';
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
    return <div className="p-4"><Spinner  size="sm" /></div>;
  }
  if (!payroll.success || !payroll.data) {
    return <p className="p-4">{payroll.message ?? 'Payroll not found'}</p>;
  }

  const run = payroll.data;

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

  return (
    <div className="w-full p-4 bg-white">
      <header className="w-full border-b mb-4 pb-3 flex justify-between items-start gap-3">
        <div>
          <h1 className="text-2xl font-bold text-gray-800">
            Payroll {formatDate(run.payPeriodStart)} – {formatDate(run.payPeriodEnd)}
          </h1>
        <PayrollPageGuide page="payroll-view" />
          <p className="text-gray-600">Status: {run.statusLabel}</p>
          <p className="text-gray-600">Gross {run.totalGrossPay} · Deductions {run.totalDeductions} · Net {run.totalNetPay}</p>
        </div>
        <BackLink />
      </header>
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
        <a href="/admin/payroll-management/payroll">Back to Payroll</a>
      </div>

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
            { label: 'Net', value: (line) => line.netPay },
            {
              label: 'Pay items',
              value: (line) => line.items.map((item) => `${item.label}: ${item.amount}`).join('; '),
            },
          ]}
        />
      </div>
      <table className="table table-striped">
        <thead>
          <tr>
            <th>Staff</th>
            <th>Hours</th>
            <th>Gross</th>
            <th>Deductions</th>
            <th>Net</th>
            <th>Pay items</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {run.staffPay.map((line) => (
            <tr key={line._id}>
              <td>{line.staffName}</td>
              <td>{line.regularHours} + OT {line.overtimeHours}</td>
              <td>{line.grossPay}</td>
              <td>{line.totalDeductions}</td>
              <td>{line.netPay}</td>
              <td>
                {line.items.map((item) => (
                  <div key={item._id}>{item.label}: {item.amount}</div>
                ))}
              </td>
              <td>
                {line.payslipId && (
                  <a href={`/admin/payroll-management/payroll/payslip?payslip_id=${line.payslipId}`}>
                    Payslip
                  </a>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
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
