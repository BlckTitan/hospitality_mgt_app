'use client';

import { digitsOnly, paymentReferenceCopy } from '../lib/paymentReference';

export function PaymentReferenceField({
  method,
  value,
  onChange,
  className = 'mt-1 w-full rounded border p-2',
}: {
  method: string;
  value: string;
  onChange: (value: string) => void;
  className?: string;
}) {
  const copy = paymentReferenceCopy(method);
  if (!copy) return null;

  return (
    <label className="text-sm sm:col-span-2">
      {copy.label} *
      <input
        inputMode="numeric"
        autoComplete="off"
        maxLength={19}
        value={value}
        placeholder="Last 4 digits"
        className={className}
        onChange={(event) => onChange(digitsOnly(event.target.value).slice(0, 19))}
      />
      <span className="mt-1 block text-xs text-gray-500">{copy.hint}</span>
    </label>
  );
}
