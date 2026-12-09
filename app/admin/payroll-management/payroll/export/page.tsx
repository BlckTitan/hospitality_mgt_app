'use client'

import { BackLink } from '../../../../../shared/pageHeader';
import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { useQuery } from 'convex/react';
import Spinner from '../../../../../shared/spinner';
import { api } from '../../../../../convex/_generated/api';
import { Id } from '../../../../../convex/_generated/dataModel';
import { PayrollPageGuide } from '../../components/payrollPageGuide';

function download(filename: string, content: string) {
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

function ExportInner() {
  const searchParams = useSearchParams();
  const payrollId = searchParams.get('payroll_id') as Id<'payrolls'> | null;
  const payroll = useQuery(
    api.payrolls.getPayroll,
    payrollId ? { payrollId: payrollId } : 'skip'
  );

  if (!payrollId) return <p className="p-4">Missing payroll id.</p>;
  if (payroll === undefined) return <div className="p-4"><Spinner  size="sm" /></div>;
  if (!payroll.success || !payroll.data) return <p className="p-4">{payroll.message}</p>;

  return (
    <div className="w-full p-4 bg-white">
      <header className="w-full border-b mb-4 pb-3 flex justify-between items-start gap-3">
      <div className="min-w-0">
        <h1 className="text-2xl font-bold text-gray-800">Payment files</h1>
        <PayrollPageGuide page="export" />
      </div>
        <BackLink />
      </header>
      {payroll.data.exports.length === 0 && (
        <p className="text-slate-600">No payment files yet. Use Download payment files on the payroll.</p>
      )}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {payroll.data.exports.map((file) => {
          const title = file.format === 'cash_sheet' ? 'Cash and mobile pay' : 'Bank file';
          const rows = (file.content ?? '').split('\n').filter(Boolean);
          const [header, ...body] = rows;
          return (
            <section key={file._id} className="rounded-lg border border-slate-200 p-4">
              <div className="flex items-start justify-between gap-3 mb-3">
                <div>
                  <h2 className="font-semibold text-slate-900">{title}</h2>
                  <p className="text-sm text-slate-500 capitalize">{file.status.replace('_', ' ')} · {Math.max(body.length, 0)} people</p>
                </div>
                {file.content && (
                  <button
                    type="button"
                    className="rounded-md bg-slate-900 px-3 py-1.5 text-sm text-white"
                    onClick={() => download(`${file.format}-${payrollId}.csv`, file.content ?? '')}
                  >
                    Download CSV
                  </button>
                )}
              </div>
              {header && (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="text-left text-slate-500">
                        {header.split(',').map((cell) => (
                          <th key={cell} className="py-1 pr-3 font-medium">{cell}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {body.map((line) => (
                        <tr key={line} className="border-t border-slate-100">
                          {line.split(',').map((cell, index) => (
                            <td key={`${line}-${index}`} className="py-1 pr-3">{cell}</td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          );
        })}
      </div>
      <p className="mt-4">
        <a className="text-sky-700 hover:underline" href={`/admin/payroll-management/payroll/view?payroll_id=${payrollId}`}>
          Back to payroll
        </a>
      </p>
    </div>
  );
}

export default function PaymentFilesPage() {
  return (
    <Suspense fallback={<div className="p-4">Loading...</div>}>
      <ExportInner />
    </Suspense>
  );
}
