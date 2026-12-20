export const TRANSACTION_REF_LAST_DIGITS = 4;

export type TransactionRefKind = 'rrn' | 'sender_account' | 'reference';

export function transactionRefKindForMethod(method: string): TransactionRefKind | null {
  if (method === 'card') return 'rrn';
  if (method === 'bank_transfer') return 'sender_account';
  if (method === 'other') return 'reference';
  return null;
}

export function digitsOnly(value: string): string {
  return value.replace(/\D/g, '');
}

/** Keep the last 4 digits. A full RRN or account number is accepted and shortened. */
export function normalizeTransactionRefLastDigits(raw: string | undefined): string | null {
  const digits = digitsOnly(raw ?? '');
  if (digits.length < TRANSACTION_REF_LAST_DIGITS) return null;
  return digits.slice(-TRANSACTION_REF_LAST_DIGITS);
}

export function paymentReferenceCopy(method: string): { label: string; hint: string; error: string } | null {
  const kind = transactionRefKindForMethod(method);
  if (kind === 'rrn') {
    return {
      label: 'Last 4 digits of RRN',
      hint: 'From the POS printout. Used to match this card payment to the company account.',
      error: 'Enter the last 4 digits of the RRN from the POS printout',
    };
  }
  if (kind === 'sender_account') {
    return {
      label: 'Last 4 digits of sending account',
      hint: 'From the transfer confirmation. Used to match this payment to the company account.',
      error: 'Enter the last 4 digits of the sending account',
    };
  }
  if (kind === 'reference') {
    return {
      label: 'Last 4 digits of transaction reference',
      hint: 'Used to match this payment to the company account.',
      error: 'Enter the last 4 digits of the transaction reference',
    };
  }
  return null;
}

export function transactionRefError(method: string, raw?: string): string | null {
  const copy = paymentReferenceCopy(method);
  if (!copy) return null;
  if (!normalizeTransactionRefLastDigits(raw)) return copy.error;
  return null;
}

export function formatTransactionRef(
  kind: TransactionRefKind | string | undefined,
  lastDigits: string | undefined,
): string | null {
  if (!lastDigits) return null;
  if (kind === 'rrn') return `RRN ending ${lastDigits}`;
  if (kind === 'sender_account') return `Sending account ending ${lastDigits}`;
  return `Reference ending ${lastDigits}`;
}

const DESK_PAYMENT_LABEL: Record<string, string> = {
  cash: 'Cash',
  card: 'Card',
  bank_transfer: 'Transfer',
  other: 'Other',
};

export function formatDeskPaymentSummary(payment: {
  paymentMethod: string;
  transactionRefLastDigits?: string | null;
}): string {
  const method = DESK_PAYMENT_LABEL[payment.paymentMethod] ?? payment.paymentMethod.replace(/_/g, ' ');
  if (payment.paymentMethod === 'cash' || !payment.transactionRefLastDigits) return method;
  return `${method} · ${payment.transactionRefLastDigits}`;
}

export function formatDeskPaymentSummaries(
  payments: Array<{ paymentMethod: string; transactionRefLastDigits?: string | null }> | undefined,
): string {
  if (!payments?.length) return '—';
  return payments.map(formatDeskPaymentSummary).join(', ');
}
