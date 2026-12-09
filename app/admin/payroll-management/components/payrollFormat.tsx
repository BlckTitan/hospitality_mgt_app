export function formatPayrollMoney(amount?: number | null, country?: string) {
  const value = amount ?? 0;
  if (country === 'NG') {
    return value.toLocaleString('en-NG', { style: 'currency', currency: 'NGN' });
  }
  return value.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function payrollStatusClass(status: string) {
  if (status === 'paid') return 'bg-emerald-50 text-emerald-800 ring-emerald-200';
  if (status === 'processed') return 'bg-sky-50 text-sky-800 ring-sky-200';
  if (status === 'approved') return 'bg-indigo-50 text-indigo-800 ring-indigo-200';
  if (status === 'calculated') return 'bg-amber-50 text-amber-900 ring-amber-200';
  return 'bg-slate-100 text-slate-700 ring-slate-200';
}

export function PayrollStatus({ status, label }: { status: string; label: string }) {
  return (
    <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset ${payrollStatusClass(status)}`}>
      {label}
    </span>
  );
}
