'use client'

import { BackLink } from '../../../shared/pageHeader';
import Link from 'next/link';
import { PayrollPageGuide } from './components/payrollPageGuide';
import { usePermissions } from '../../../hooks/usePermissions';

const hubLinks = [
  {
    href: '/admin/payroll-management/payroll',
    label: 'Payroll',
    detail: 'Start a run, prepare pay, approve, and mark it paid.',
  },
  {
    href: '/admin/shift-management/hours',
    label: 'Hours',
    detail: 'Approve time before it can be paid. Locked after prepare.',
  },
  {
    href: '/admin/payroll-management/time-off',
    label: 'Time off',
    detail: 'Paid leave pays hourly staff. Unpaid leave reduces salary.',
  },
  {
    href: '/admin/payroll-management/settings',
    label: 'Payroll settings',
    detail: 'Pay cycle, holidays, premiums, and statutory pay items.',
  },
];

export default function PayrollManagementPage() {
  const { canAccessRoute, isLoading } = usePermissions();
  const visibleLinks = hubLinks.filter((link) => canAccessRoute(link.href));

  return (
    <div className="w-full p-4 bg-white">
      <header className="w-full border-b mb-4 pb-3 flex justify-between items-start gap-3">
      <div className="min-w-0">
        <h1 className="text-2xl font-bold text-gray-800">Payroll</h1>
        <PayrollPageGuide page="hub" />
      </div>
        <BackLink />
      </header>
      {isLoading ? (
        <p>Loading...</p>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {visibleLinks.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              className="rounded-lg border border-slate-200 p-4 hover:border-slate-400 hover:bg-slate-50"
            >
              <span className="block font-semibold text-slate-900">{link.label}</span>
              <span className="block text-sm text-slate-600 mt-1">{link.detail}</span>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
